import {
  TETO_DE_RECEBIMENTOS,
  buscarRecebimentosPorMarcar,
  contarRecebimentosPorMarcar,
} from "@/lib/recebimentos-por-marcar";
import { beforeEach, describe, expect, it, vi } from "vitest";

interface Linha {
  id: string;
  customer_name: string;
  updated_at: string;
  total: number;
  subtotal: number;
  discount: number | null;
  shipping: number | null;
}

interface ConsultaRegistrada {
  cabeca: boolean;
  contar: boolean;
  soTotalZero: boolean;
  ordens: Array<[string, { ascending: boolean }]>;
  limite: number | null;
  alcance: [number, number] | null;
}

interface RespostaSimulada {
  data: Linha[] | null;
  count: number | null;
  error: Error | null;
}

const mocks = vi.hoisted(() => {
  const estado: {
    consultas: ConsultaRegistrada[];
    responder: (
      consulta: ConsultaRegistrada,
      indice: number,
    ) => RespostaSimulada;
  } = {
    consultas: [],
    responder: () => ({ data: [], count: 0, error: null }),
  };

  function criarConsulta(opcoes?: { count?: string; head?: boolean }) {
    const registro: ConsultaRegistrada = {
      cabeca: opcoes?.head === true,
      contar: opcoes?.count === "exact",
      soTotalZero: false,
      ordens: [],
      limite: null,
      alcance: null,
    };

    const construtor = {
      eq(coluna: string, valor: unknown) {
        if (coluna === "total" && valor === 0) registro.soTotalZero = true;
        return construtor;
      },
      or: () => construtor,
      is: () => construtor,
      gte: () => construtor,
      order(coluna: string, opcoesOrdem: { ascending: boolean }) {
        registro.ordens.push([coluna, opcoesOrdem]);
        return construtor;
      },
      limit(quantos: number) {
        registro.limite = quantos;
        return construtor;
      },
      range(de: number, ate: number) {
        registro.alcance = [de, ate];
        return construtor;
      },
      // biome-ignore lint/suspicious/noThenProperty: dublê do query builder thenable do Supabase
      then(
        ok: (resposta: RespostaSimulada) => unknown,
        falha?: (e: unknown) => unknown,
      ) {
        const indice = estado.consultas.length;
        const copia: ConsultaRegistrada = {
          ...registro,
          ordens: [...registro.ordens],
        };
        estado.consultas.push(copia);
        return Promise.resolve(estado.responder(copia, indice)).then(ok, falha);
      },
    };

    return construtor;
  }

  const fromMock = vi.fn((tabela: string) => {
    if (tabela === "politica_devolucao") {
      const politica = {
        select: () => politica,
        eq: () => politica,
        maybeSingle: async () => ({ data: null, error: null }),
      };
      return politica;
    }
    return {
      select: (_colunas: string, opcoes?: { count?: string; head?: boolean }) =>
        criarConsulta(opcoes),
    };
  });

  return { estado, fromMock };
});

vi.mock("@/lib/supabase", () => ({ supabase: { from: mocks.fromMock } }));

const real = (n: number): Linha => ({
  id: `ped-${String(n).padStart(4, "0")}`,
  customer_name: `Cliente ${n}`,
  updated_at: "2026-11-20T12:00:00.000Z",
  total: 50,
  subtotal: 50,
  discount: 0,
  shipping: 0,
});

const brinde = (n: number): Linha => ({
  ...real(n),
  total: 0,
  subtotal: 0,
});

const faixaDe = (
  inicio: number,
  quantidade: number,
  fabrica: (n: number) => Linha = brinde,
): Linha[] => Array.from({ length: quantidade }, (_, i) => fabrica(inicio + i));

beforeEach(() => {
  mocks.estado.consultas = [];
  mocks.estado.responder = () => ({ data: [], count: 0, error: null });
});

describe("contarRecebimentosPorMarcar — blindagem Escala 300", () => {
  it("1 página: lê os brindes em uma consulta paginada e devolve o saldo correto", async () => {
    mocks.estado.responder = (c) =>
      c.cabeca
        ? { data: null, count: 40, error: null }
        : { data: faixaDe(0, 10, brinde), count: null, error: null };

    await expect(contarRecebimentosPorMarcar()).resolves.toBe(30);

    const paginas = mocks.estado.consultas.filter((c) => !c.cabeca);
    expect(paginas).toHaveLength(1);
    expect(paginas[0]?.alcance).toEqual([0, 99]);
    expect(paginas[0]?.ordens).toEqual([["id", { ascending: true }]]);
  });

  it("múltiplas páginas: percorre 3 páginas de brindes e não faz leitura extra", async () => {
    const linhas = faixaDe(0, 220, brinde);
    mocks.estado.responder = (c) => {
      if (c.cabeca) return { data: null, count: 250, error: null };
      const [de = 0, ate = 99] = c.alcance ?? [];
      return { data: linhas.slice(de, ate + 1), count: null, error: null };
    };

    await expect(contarRecebimentosPorMarcar()).resolves.toBe(30);

    const paginas = mocks.estado.consultas.filter((c) => !c.cabeca);
    expect(paginas.map((p) => p.alcance)).toEqual([
      [0, 99],
      [100, 199],
      [200, 299],
    ]);
  });

  it("exatamente o limite de 20 páginas (2.000 brindes): lê todas as 20 páginas sem 21ª consulta", async () => {
    const linhas = faixaDe(0, 2000, brinde);
    mocks.estado.responder = (c) => {
      if (c.cabeca) return { data: null, count: 2000, error: null };
      const [de = 0, ate = 99] = c.alcance ?? [];
      return { data: linhas.slice(de, ate + 1), count: null, error: null };
    };

    await expect(contarRecebimentosPorMarcar()).resolves.toBe(0);

    const paginas = mocks.estado.consultas.filter((c) => !c.cabeca);
    expect(paginas).toHaveLength(20);
    expect(paginas[0]?.alcance).toEqual([0, 99]);
    expect(paginas[19]?.alcance).toEqual([1900, 1999]);
  });

  it("loja grande (> 20 páginas / 2.500 brindes): para no teto defensivo sem laço ilimitado e nunca faz 21ª consulta", async () => {
    const linhas = faixaDe(0, 2500, brinde);
    mocks.estado.responder = (c) => {
      if (c.cabeca) return { data: null, count: 2500, error: null };
      const [de = 0, ate = 99] = c.alcance ?? [];
      return { data: linhas.slice(de, ate + 1), count: null, error: null };
    };

    // Leu 20 páginas (2.000 brindes) de 2.500 candidatos: saldo conservador = 500.
    await expect(contarRecebimentosPorMarcar()).resolves.toBe(500);

    const paginas = mocks.estado.consultas.filter((c) => !c.cabeca);
    expect(paginas).toHaveLength(20);
    expect(paginas[19]?.alcance).toEqual([1900, 1999]);
  });

  it("deduplica brindes repetidos por deslocamento entre páginas", async () => {
    mocks.estado.responder = (c) => {
      if (c.cabeca) return { data: null, count: 150, error: null };
      if (c.alcance?.[0] === 0) {
        return { data: faixaDe(0, 100, brinde), count: null, error: null };
      }
      // Deslocamento: ped-0099 aparece novamente no começo da segunda página + 19 novos.
      return {
        data: [brinde(99), ...faixaDe(100, 19, brinde)],
        count: null,
        error: null,
      };
    };

    // 150 - 119 brindes únicos = 31 (e não 30).
    await expect(contarRecebimentosPorMarcar()).resolves.toBe(31);
  });

  it("interrupção limpa via AbortSignal: já abortado não consulta o banco e abortado no meio para na página atual", async () => {
    const controllerJaAbortado = new AbortController();
    controllerJaAbortado.abort();

    await expect(
      contarRecebimentosPorMarcar({ signal: controllerJaAbortado.signal }),
    ).resolves.toBe(0);
    expect(mocks.estado.consultas).toHaveLength(0);

    mocks.estado.consultas = [];
    const controllerNoMeio = new AbortController();
    mocks.estado.responder = (c) => {
      if (c.cabeca) return { data: null, count: 500, error: null };
      controllerNoMeio.abort();
      return { data: faixaDe(0, 100, brinde), count: null, error: null };
    };

    await expect(
      contarRecebimentosPorMarcar({ signal: controllerNoMeio.signal }),
    ).resolves.toBe(400);
    expect(mocks.estado.consultas.filter((c) => !c.cabeca)).toHaveLength(1);
  });

  it("interrupção limpa via deveInterromper para antes da próxima página", async () => {
    let parar = false;
    mocks.estado.responder = (c) => {
      if (c.cabeca) return { data: null, count: 500, error: null };
      parar = true;
      return { data: faixaDe(0, 100, brinde), count: null, error: null };
    };

    await expect(
      contarRecebimentosPorMarcar({ deveInterromper: () => parar }),
    ).resolves.toBe(400);
    expect(mocks.estado.consultas.filter((c) => !c.cabeca)).toHaveLength(1);
  });
});

describe("buscarRecebimentosPorMarcar — blindagem Escala 300", () => {
  it("exatamente 20 páginas (2.000 brindes): percorre as 20 páginas e termina com truncou: false", async () => {
    const linhas = faixaDe(0, 2000, brinde);
    mocks.estado.responder = (c) => {
      if (c.alcance === null) {
        return {
          data: linhas.slice(0, TETO_DE_RECEBIMENTOS),
          count: 2000,
          error: null,
        };
      }
      return {
        data: linhas.slice(c.alcance[0], c.alcance[1] + 1),
        count: null,
        error: null,
      };
    };

    const resultado = await buscarRecebimentosPorMarcar();

    expect(resultado).toEqual({ recebimentos: [], truncou: false });
    expect(mocks.estado.consultas).toHaveLength(20);
  });

  it("loja grande (> 20 páginas / 2.500 brindes): para na 20ª consulta sem laço infinito e marca truncou: true", async () => {
    const linhas = faixaDe(0, 2500, brinde);
    mocks.estado.responder = (c) => {
      if (c.alcance === null) {
        return {
          data: linhas.slice(0, TETO_DE_RECEBIMENTOS),
          count: 2500,
          error: null,
        };
      }
      return {
        data: linhas.slice(c.alcance[0], c.alcance[1] + 1),
        count: null,
        error: null,
      };
    };

    const resultado = await buscarRecebimentosPorMarcar();

    expect(resultado).toEqual({ recebimentos: [], truncou: true });
    expect(mocks.estado.consultas).toHaveLength(20);
    expect(mocks.estado.consultas[19]?.alcance).toEqual([1900, 1999]);
  });

  it("deduplica pedido real repetido por deslocamento entre páginas sem truncar em falso", async () => {
    mocks.estado.responder = (c) => {
      if (c.alcance === null) {
        return {
          data: faixaDe(0, 100, real),
          count: 101,
          error: null,
        };
      }
      // Deslocamento repetiu ped-0099 na segunda página em vez de trazer um 101º distinto.
      return {
        data: [real(99)],
        count: null,
        error: null,
      };
    };

    const resultado = await buscarRecebimentosPorMarcar();

    expect(resultado.recebimentos).toHaveLength(100);
    expect(resultado.truncou).toBe(false);
    expect(new Set(resultado.recebimentos.map((r) => r.id)).size).toBe(100);
  });

  it("interrupção limpa via AbortSignal e deveInterromper para antes da próxima página", async () => {
    const controller = new AbortController();
    mocks.estado.responder = () => {
      controller.abort();
      return { data: faixaDe(0, 100, brinde), count: 500, error: null };
    };

    await expect(
      buscarRecebimentosPorMarcar({ signal: controller.signal }),
    ).resolves.toEqual({ recebimentos: [], truncou: false });
    expect(mocks.estado.consultas).toHaveLength(1);

    mocks.estado.consultas = [];
    let parar = false;
    mocks.estado.responder = () => {
      parar = true;
      return { data: faixaDe(0, 100, brinde), count: 500, error: null };
    };

    await expect(
      buscarRecebimentosPorMarcar({ deveInterromper: () => parar }),
    ).resolves.toEqual({ recebimentos: [], truncou: false });
    expect(mocks.estado.consultas).toHaveLength(1);
  });
});
