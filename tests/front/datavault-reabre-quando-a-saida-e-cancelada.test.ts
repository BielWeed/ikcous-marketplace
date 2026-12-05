// @vitest-environment jsdom
//
// CICLO DE VIDA DO COFRE: `beforeunload` NÃO FECHA; `pagehide` FECHA, LIMPA
// O LISTENER E REABRE LIMPO (Lote 51-E / T51-09).
//
// Antes, o DataVault fechava a conexão no `beforeunload` e nunca chamava
// `removeEventListener`. Isso tinha três defeitos:
//   1. `beforeunload` dispara mesmo quando a pessoa CANCELA a saída no diálogo
//      de formulário sujo — fechando uma conexão saudável à toa.
//   2. `beforeunload` inibe o `bfcache` e não é confiável no Safari/iOS, onde
//      `pagehide` é o evento confiável de saída.
//   3. Sem `removeEventListener` no `cleanClose`, em `onversionchange`, em
//      `destroy()` e antes de novo registro em `onsuccess`, cada reabertura
//      vazava um listener novo em `window`.
//
// Sem fake-indexeddb no projeto, o `indexedDB` é um dublê mínimo: `open`
// responde com uma conexão que sabe fechar, expor `onversionchange` e lançar
// na transação se alguém tentar ler uma conexão morta.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DataVault } from "@/lib/dataVault";

interface ConexaoFalsa {
  objectStoreNames: string[];
  close: ReturnType<typeof vi.fn>;
  transaction: () => never;
  onversionchange: (() => void) | null;
}

interface PedidoFalso {
  result: ConexaoFalsa;
  onsuccess: (() => void) | null;
  onerror: (() => void) | null;
  onblocked: (() => void) | null;
}

let conexoes: ConexaoFalsa[];
let pedidos: PedidoFalso[];
let abrirAutomaticamente = true;

function criarConexaoFalsa(): ConexaoFalsa {
  return {
    objectStoreNames: [],
    close: vi.fn(),
    // Conexão fechada: o navegador lança aqui, e `getAll` vira `[]`.
    transaction: () => {
      throw new DOMException("closing", "InvalidStateError");
    },
    onversionchange: null,
  };
}

function listenersDe(
  spy: { mock: { calls: unknown[][] } },
  evento: string,
): unknown[] {
  return spy.mock.calls.filter(([tipo]) => tipo === evento).map(([, fn]) => fn);
}

beforeEach(() => {
  conexoes = [];
  pedidos = [];
  abrirAutomaticamente = true;
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("indexedDB", {
    open: () => {
      const conexao = criarConexaoFalsa();
      conexoes.push(conexao);
      const pedido: PedidoFalso = {
        result: conexao,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      pedidos.push(pedido);
      if (abrirAutomaticamente) {
        queueMicrotask(() => pedido.onsuccess?.());
      }
      return pedido;
    },
  });
});

afterEach(() => {
  DataVault.destroy();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("DataVault — ciclo de vida com pagehide e limpeza de listeners", () => {
  it("beforeunload (saída cancelada em formulário sujo) NÃO fecha a conexão", async () => {
    const addSpy = vi.spyOn(window, "addEventListener");

    const instancia = await DataVault.init();
    expect(instancia.isClosed()).toBe(false);
    expect(listenersDe(addSpy, "beforeunload")).toHaveLength(0);

    // A pessoa tentou sair com formulário sujo, o diálogo apareceu e ela ficou.
    window.dispatchEvent(new Event("beforeunload"));

    expect(conexoes[0].close).not.toHaveBeenCalled();
    expect(instancia.isClosed()).toBe(false);
    // A conexão continua viva e o singleton devolve a mesma instância.
    expect(await DataVault.init()).toBe(instancia);
    expect(conexoes).toHaveLength(1);
  });

  it("pagehide fecha a conexão, remove o listener e init() reabre uma conexão nova", async () => {
    const addSpy = vi.spyOn(window, "addEventListener");
    const removeSpy = vi.spyOn(window, "removeEventListener");

    const antes = await DataVault.init();
    expect(antes.isClosed()).toBe(false);
    // Controle: sem evento de saída, init() devolve a MESMA instância.
    expect(await DataVault.init()).toBe(antes);
    expect(conexoes).toHaveLength(1);

    const adicionados = listenersDe(addSpy, "pagehide");
    expect(adicionados).toHaveLength(1);

    window.dispatchEvent(new Event("pagehide"));

    expect(conexoes[0].close).toHaveBeenCalledTimes(1);
    expect(antes.isClosed()).toBe(true);
    expect(listenersDe(removeSpy, "pagehide")).toEqual([adicionados[0]]);

    // Um segundo pagehide antes de reabrir não fecha de novo nem vaza handler.
    window.dispatchEvent(new Event("pagehide"));
    expect(conexoes[0].close).toHaveBeenCalledTimes(1);

    // Retorno do bfcache (ex.: pageshow ou próxima leitura) reabre limpo.
    const depois = await DataVault.init();
    expect(depois).not.toBe(antes);
    expect(depois.isClosed()).toBe(false);
    expect(conexoes).toHaveLength(2);
  });

  it("reaberturas sucessivas via pagehide não acumulam listeners em window", async () => {
    const addSpy = vi.spyOn(window, "addEventListener");
    const removeSpy = vi.spyOn(window, "removeEventListener");

    for (let i = 0; i < 3; i++) {
      const instancia = await DataVault.init();
      expect(instancia.isClosed()).toBe(false);
      window.dispatchEvent(new Event("pagehide"));
      expect(instancia.isClosed()).toBe(true);
    }

    expect(conexoes).toHaveLength(3);
    for (const conexao of conexoes) {
      expect(conexao.close).toHaveBeenCalledTimes(1);
    }

    const adicionados = listenersDe(addSpy, "pagehide");
    const removidos = listenersDe(removeSpy, "pagehide");
    expect(adicionados).toHaveLength(3);
    expect(removidos).toEqual(adicionados);
  });

  it("reaberturas sucessivas via DataVault.destroy() removem o listener anterior", async () => {
    const addSpy = vi.spyOn(window, "addEventListener");
    const removeSpy = vi.spyOn(window, "removeEventListener");

    const primeira = await DataVault.init();
    DataVault.destroy();
    expect(primeira.isClosed()).toBe(true);
    expect(conexoes[0].close).toHaveBeenCalledTimes(1);

    // Evento pagehide após destroy() não volta a fechar a primeira conexão.
    window.dispatchEvent(new Event("pagehide"));
    expect(conexoes[0].close).toHaveBeenCalledTimes(1);

    const segunda = await DataVault.init();
    DataVault.destroy();
    expect(segunda.isClosed()).toBe(true);
    expect(conexoes[1].close).toHaveBeenCalledTimes(1);

    const terceira = await DataVault.init();
    window.dispatchEvent(new Event("pagehide"));
    expect(terceira.isClosed()).toBe(true);
    expect(conexoes[2].close).toHaveBeenCalledTimes(1);
    expect(conexoes[0].close).toHaveBeenCalledTimes(1);
    expect(conexoes[1].close).toHaveBeenCalledTimes(1);

    const adicionados = listenersDe(addSpy, "pagehide");
    const removidos = listenersDe(removeSpy, "pagehide");
    expect(adicionados).toHaveLength(3);
    expect(removidos).toEqual(adicionados);
  });

  it("db.onversionchange remove o listener pagehide antes de soltar o singleton", async () => {
    const addSpy = vi.spyOn(window, "addEventListener");
    const removeSpy = vi.spyOn(window, "removeEventListener");

    const primeira = await DataVault.init();
    expect(conexoes[0].onversionchange).toBeTypeOf("function");

    conexoes[0].onversionchange?.();
    expect(conexoes[0].close).toHaveBeenCalledTimes(1);
    expect(primeira.isClosed()).toBe(true);

    const adicionadosAposPrimeira = listenersDe(addSpy, "pagehide");
    expect(adicionadosAposPrimeira).toHaveLength(1);
    expect(listenersDe(removeSpy, "pagehide")).toEqual([
      adicionadosAposPrimeira[0],
    ]);

    const segunda = await DataVault.init();
    expect(segunda).not.toBe(primeira);
    expect(segunda.isClosed()).toBe(false);

    // Disparar pagehide fecha somente a conexão nova; a primeira não é tocada de novo.
    window.dispatchEvent(new Event("pagehide"));
    expect(conexoes[0].close).toHaveBeenCalledTimes(1);
    expect(conexoes[1].close).toHaveBeenCalledTimes(1);
    expect(segunda.isClosed()).toBe(true);

    const adicionados = listenersDe(addSpy, "pagehide");
    const removidos = listenersDe(removeSpy, "pagehide");
    expect(adicionados).toHaveLength(2);
    expect(removidos).toEqual(adicionados);
  });

  it.each([
    {
      descricao:
        "1º pedido vence e retry + 2º chamador chegam depois ([0]->[1])",
      ordem: "0->1" as const,
    },
    {
      descricao:
        "retry vence e 1º pedido + 2º chamador chegam depois ([1]->[0])",
      ordem: "1->0" as const,
    },
  ])(
    "corrida pós-onblocked ($descricao): fecha conexões redundantes, preserva o singleton e registra só 1 listener pagehide",
    async ({ ordem }) => {
      abrirAutomaticamente = false;
      const addSpy = vi.spyOn(window, "addEventListener");
      const removeSpy = vi.spyOn(window, "removeEventListener");

      // 1º open fica bloqueado (onblocked) e dispara retry (2º open); antes
      // de qualquer onsuccess, um 2º chamador inicia novo open (3º pedido).
      const promessa1 = DataVault.init(1, 0);
      expect(pedidos).toHaveLength(1);
      pedidos[0].onblocked?.();

      // Aguarda o retry agendar e abrir o 2º pedido.
      await vi.waitFor(() => {
        expect(pedidos).toHaveLength(2);
      });

      const promessa2 = DataVault.init(0, 0);
      expect(pedidos).toHaveLength(3);

      const pedidoVencedor = ordem === "0->1" ? pedidos[0] : pedidos[1];
      const pedidoPerdedor = ordem === "0->1" ? pedidos[1] : pedidos[0];
      const conexaoVencedora = ordem === "0->1" ? conexoes[0] : conexoes[1];
      const conexaoPerdedora = ordem === "0->1" ? conexoes[1] : conexoes[0];

      pedidoVencedor.onsuccess?.();
      pedidoPerdedor.onsuccess?.();
      pedidos[2].onsuccess?.();

      const [instancia1, instancia2] = await Promise.all([
        promessa1,
        promessa2,
      ]);

      // Ambos os chamadores (e uma nova chamada a init) recebem o MESMO singleton vivo.
      expect(instancia2).toBe(instancia1);
      expect(await DataVault.init()).toBe(instancia1);
      expect(instancia1.isClosed()).toBe(false);

      // As conexões redundantes foram fechadas imediatamente no onsuccess;
      // a conexão vencedora permanece aberta até o pagehide.
      expect(conexaoVencedora.close).not.toHaveBeenCalled();
      expect(conexaoPerdedora.close).toHaveBeenCalledTimes(1);
      expect(conexoes[2].close).toHaveBeenCalledTimes(1);

      // Apenas 1 listener pagehide foi registrado em window (nenhum duplicado).
      const adicionados = listenersDe(addSpy, "pagehide");
      expect(adicionados).toHaveLength(1);
      expect(listenersDe(removeSpy, "pagehide")).toHaveLength(0);

      // No pagehide, a conexão ativa fecha 1x e o único listener é removido:
      // todas as conexões ficam fechadas (0 handles abertos) e 0 listeners ativos.
      window.dispatchEvent(new Event("pagehide"));
      expect(instancia1.isClosed()).toBe(true);
      expect(conexaoVencedora.close).toHaveBeenCalledTimes(1);
      expect(conexaoPerdedora.close).toHaveBeenCalledTimes(1);
      expect(conexoes[2].close).toHaveBeenCalledTimes(1);
      expect(listenersDe(removeSpy, "pagehide")).toEqual(adicionados);
    },
  );
});
