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
  sinal: AbortSignal | undefined;
}

interface RespostaSimulada {
  data: Linha[] | null;
  count?: number | null;
  error: { message: string } | Error | null;
}

const mocks = vi.hoisted(() => {
  const estado: {
    consultas: ConsultaRegistrada[];
    sinaisPolitica: Array<AbortSignal | undefined>;
    responder: (
      consulta: ConsultaRegistrada,
      indice: number,
    ) => RespostaSimulada | Promise<RespostaSimulada>;
  } = {
    consultas: [],
    sinaisPolitica: [],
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
      sinal: undefined,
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
      abortSignal(signal: AbortSignal) {
        registro.sinal = signal;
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
        return Promise.resolve()
          .then(() => estado.responder(copia, indice))
          .then(ok, falha);
      },
    };

    return construtor;
  }

  const fromMock = vi.fn((tabela: string) => {
    if (tabela === "politica_devolucao") {
      let sinalAtual: AbortSignal | undefined;
      const politica = {
        select: () => politica,
        eq: () => politica,
        abortSignal: (signal: AbortSignal) => {
          sinalAtual = signal;
          return politica;
        },
        maybeSingle: async () => {
          estado.sinaisPolitica.push(sinalAtual);
          return { data: null, error: null };
        },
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
  mocks.estado.sinaisPolitica = [];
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

  it("repassa signal via abortSignal para politica_devolucao e consultas de marketplace_orders", async () => {
    const controller = new AbortController();
    mocks.estado.responder = (c) =>
      c.cabeca
        ? { data: null, count: 10, error: null }
        : { data: faixaDe(0, 2, brinde), count: null, error: null };

    await expect(
      contarRecebimentosPorMarcar({ signal: controller.signal }),
    ).resolves.toBe(8);

    expect(mocks.estado.sinaisPolitica).toEqual([controller.signal]);
    expect(mocks.estado.consultas).toHaveLength(2);
    for (const consulta of mocks.estado.consultas) {
      expect(consulta.sinal).toBe(controller.signal);
    }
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

  it("trata retorno { error: AbortError } e Promise rejeitada com AbortError sem lançar na consulta head e em página intermediária", async () => {
    // 1) Retorno PostgREST { error: AbortError } na consulta head com signal abortado.
    const ctrlHeadErro = new AbortController();
    mocks.estado.responder = () => {
      ctrlHeadErro.abort();
      return {
        data: null,
        count: null,
        error: { message: "AbortError: signal is aborted without reason" },
      };
    };
    await expect(
      contarRecebimentosPorMarcar({ signal: ctrlHeadErro.signal }),
    ).resolves.toBe(0);

    // 2) Promise rejeitada com AbortError na consulta head com signal abortado.
    const ctrlHeadRejeicao = new AbortController();
    mocks.estado.responder = () => {
      ctrlHeadRejeicao.abort();
      return Promise.reject(
        new DOMException("The operation was aborted.", "AbortError"),
      );
    };
    await expect(
      contarRecebimentosPorMarcar({ signal: ctrlHeadRejeicao.signal }),
    ).resolves.toBe(0);

    // 3) Retorno PostgREST { error: AbortError } em página intermediária preserva acumulado sem lançar.
    const ctrlPaginaErro = new AbortController();
    mocks.estado.responder = (c) => {
      if (c.cabeca) return { data: null, count: 500, error: null };
      if (c.alcance?.[0] === 0) {
        return { data: faixaDe(0, 100, brinde), count: null, error: null };
      }
      ctrlPaginaErro.abort();
      return {
        data: null,
        count: null,
        error: { message: "AbortError: aborted in flight" },
      };
    };
    await expect(
      contarRecebimentosPorMarcar({ signal: ctrlPaginaErro.signal }),
    ).resolves.toBe(400);

    // 4) Promise rejeitada com AbortError em página intermediária preserva acumulado sem lançar.
    const ctrlPaginaRejeicao = new AbortController();
    mocks.estado.responder = (c) => {
      if (c.cabeca) return { data: null, count: 500, error: null };
      if (c.alcance?.[0] === 0) {
        return { data: faixaDe(0, 100, brinde), count: null, error: null };
      }
      ctrlPaginaRejeicao.abort();
      return Promise.reject(
        new DOMException("The operation was aborted.", "AbortError"),
      );
    };
    await expect(
      contarRecebimentosPorMarcar({ signal: ctrlPaginaRejeicao.signal }),
    ).resolves.toBe(400);
  });

  it("erro real com signal não abortado continua lançando normalmente na consulta head e em página intermediária", async () => {
    const ctrlAtivo = new AbortController();
    mocks.estado.responder = () => ({
      data: null,
      count: null,
      error: new Error("falha real no head"),
    });
    await expect(
      contarRecebimentosPorMarcar({ signal: ctrlAtivo.signal }),
    ).rejects.toThrow("falha real no head");

    mocks.estado.responder = (c) => {
      if (c.cabeca) return { data: null, count: 500, error: null };
      if (c.alcance?.[0] === 0) {
        return { data: faixaDe(0, 100, brinde), count: null, error: null };
      }
      return Promise.reject(new Error("rede caiu na segunda página"));
    };
    await expect(
      contarRecebimentosPorMarcar({ signal: ctrlAtivo.signal }),
    ).rejects.toThrow("rede caiu na segunda página");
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

  it("count undefined ou NaN encerra na 1ª consulta com truncou: false sem disparar segunda consulta", async () => {
    for (const countInvalido of [undefined, Number.NaN]) {
      mocks.estado.consultas = [];
      mocks.estado.responder = () => ({
        data: faixaDe(0, 100, brinde),
        count: countInvalido,
        error: null,
      });

      const resultado = await buscarRecebimentosPorMarcar();

      expect(resultado).toEqual({ recebimentos: [], truncou: false });
      expect(mocks.estado.consultas).toHaveLength(1);
      expect(mocks.estado.consultas[0]?.alcance).toBeNull();
    }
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

  it("repassa signal via abortSignal para politica_devolucao e consultas paginadas", async () => {
    const controller = new AbortController();
    mocks.estado.responder = (c) =>
      c.alcance === null
        ? { data: faixaDe(0, 100, brinde), count: 101, error: null }
        : { data: [real(100)], count: null, error: null };

    const resultado = await buscarRecebimentosPorMarcar({
      signal: controller.signal,
    });

    expect(resultado.recebimentos.map((r) => r.id)).toEqual(["ped-0100"]);
    expect(resultado.truncou).toBe(false);
    expect(mocks.estado.sinaisPolitica).toEqual([controller.signal]);
    expect(mocks.estado.consultas).toHaveLength(2);
    for (const consulta of mocks.estado.consultas) {
      expect(consulta.sinal).toBe(controller.signal);
    }
  });

  it("trata retorno { error: AbortError } e Promise rejeitada com AbortError sem lançar, enquanto erro real continua lançando", async () => {
    // 1) Retorno PostgREST { error: AbortError } na 1ª consulta.
    const ctrlErro = new AbortController();
    mocks.estado.responder = () => {
      ctrlErro.abort();
      return {
        data: null,
        count: null,
        error: { message: "AbortError: aborted" },
      };
    };
    await expect(
      buscarRecebimentosPorMarcar({ signal: ctrlErro.signal }),
    ).resolves.toEqual({ recebimentos: [], truncou: false });

    // 2) Promise rejeitada com AbortError em página intermediária preserva recebimentos já lidos.
    const ctrlRejeicao = new AbortController();
    mocks.estado.responder = (c) => {
      if (c.alcance === null) {
        return {
          data: [real(1), ...faixaDe(2, 99, brinde)],
          count: 200,
          error: null,
        };
      }
      ctrlRejeicao.abort();
      return Promise.reject(
        new DOMException("The operation was aborted.", "AbortError"),
      );
    };
    const rRejeicao = await buscarRecebimentosPorMarcar({
      signal: ctrlRejeicao.signal,
    });
    expect(rRejeicao.recebimentos.map((r) => r.id)).toEqual(["ped-0001"]);
    expect(rRejeicao.truncou).toBe(false);

    // 3) Erro real com signal não abortado continua lançando.
    const ctrlAtivo = new AbortController();
    mocks.estado.responder = () => ({
      data: null,
      count: null,
      error: new Error("falha real na lista"),
    });
    await expect(
      buscarRecebimentosPorMarcar({ signal: ctrlAtivo.signal }),
    ).rejects.toThrow("falha real na lista");

    mocks.estado.responder = () => Promise.reject(new Error("rede caiu"));
    await expect(
      buscarRecebimentosPorMarcar({ signal: ctrlAtivo.signal }),
    ).rejects.toThrow("rede caiu");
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
