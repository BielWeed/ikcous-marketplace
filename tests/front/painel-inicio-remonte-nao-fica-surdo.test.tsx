// @vitest-environment jsdom
//
// usePainelInicio — saida de canal compartilhada no modulo (`realtime-saidas`):
// 1. Desmontar uma instancia (nao apenas `active=false`) e montar uma NOVA
//    instancia antes de o servidor confirmar `removeChannel` nao deixa
//    `"admin-inicio-pedidos"` surdo.
// 2. Desativar -> reativar -> desativar antes de `confirmarSaidas` nao deixa o
//    canal aberto.
// 3. Callback tardio de evento apos cleanup (`encerrado`) nao agenda nem roda
//    nova leitura.
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  chamadas: 0,
  tempoReal: null as null | ReturnType<
    typeof import("./fixtures/tempo-real-fiel").criarTempoRealFiel
  >,
  ouvintesCapturados: [] as Array<() => void>,
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ session: { user: { id: "admin-fixture" } } }),
}));
vi.mock("@/lib/crm", () => ({
  lerPainelInicio: (d: unknown) => d,
  lerAssinaturaDaLoja: (d: unknown) => d,
  mensagemDeErroDoPainel: () => "Falha de leitura",
}));
vi.mock("@/lib/supabase", async () => {
  const { criarTempoRealFiel } = await import("./fixtures/tempo-real-fiel");
  h.tempoReal = criarTempoRealFiel();
  return {
    supabase: {
      rpc: (nome: string) =>
        Promise.resolve({
          data: nome === "painel_inicio" ? { total: ++h.chamadas } : null,
          error: null,
        }),
      channel: (nome: string) => {
        const canal = h.tempoReal!.channel(nome);
        const onOriginal = canal.on;
        canal.on = (
          tipo: string,
          filtro: { table: string },
          ouvinte: () => void,
        ) => {
          h.ouvintesCapturados.push(ouvinte);
          return onOriginal(tipo, filtro, ouvinte);
        };
        return canal;
      },
      removeChannel: (canal: any) => h.tempoReal!.removeChannel(canal),
    },
  };
});

// @ts-expect-error flag interna do React, sem tipo publico.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

async function drenarMicrotasks() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("usePainelInicio — remonte entre instancias e cancelamento", () => {
  let raiz: Root;
  let div: HTMLDivElement;
  let Sonda: (props: { ativo: boolean }) => null;

  async function passar(ms = 2000) {
    await act(async () => vi.advanceTimersByTimeAsync(ms));
  }

  beforeEach(async () => {
    vi.resetModules();
    vi.useFakeTimers();
    h.chamadas = 0;
    h.ouvintesCapturados.length = 0;
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    div = document.createElement("div");
    document.body.appendChild(div);
    raiz = createRoot(div);
    const { usePainelInicio } = await import("@/hooks/usePainelInicio");
    Sonda = ({ ativo }) => {
      const estado = usePainelInicio(ativo);
      useEffect(() => {
        void estado;
      });
      return null;
    };
  });

  afterEach(async () => {
    await act(async () => {
      raiz.unmount();
    });
    h.tempoReal?.confirmarSaidas();
    await drenarMicrotasks();
    div.remove();
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("desmontar a instancia e montar outra antes de confirmarSaidas mantem o canal vivo", async () => {
    await act(async () => raiz.render(<Sonda ativo />));
    await passar(250);
    const tempoReal = h.tempoReal!;
    expect(tempoReal.juntados("admin-inicio-pedidos")).toHaveLength(1);

    // Desmonta por completo (perde qualquer ref local de instancia) e remonta.
    await act(async () => raiz.unmount());
    raiz = createRoot(div);
    await act(async () => raiz.render(<Sonda ativo />));

    await act(async () => {
      tempoReal.confirmarSaidas();
    });
    await drenarMicrotasks();
    await passar();

    expect(tempoReal.juntados("admin-inicio-pedidos")).toHaveLength(1);
    const antes = h.chamadas;
    await act(async () => {
      tempoReal.emitir("marketplace_orders");
    });
    await passar();
    expect(h.chamadas).toBeGreaterThan(antes);
  });

  it("desativar -> reativar -> desativar antes de confirmarSaidas nao abre canal morto", async () => {
    await act(async () => raiz.render(<Sonda ativo />));
    const tempoReal = h.tempoReal!;
    expect(tempoReal.juntados("admin-inicio-pedidos")).toHaveLength(1);

    await act(async () => raiz.render(<Sonda ativo={false} />));
    await act(async () => raiz.render(<Sonda ativo />));
    await act(async () => raiz.render(<Sonda ativo={false} />));

    await act(async () => {
      tempoReal.confirmarSaidas();
    });
    await drenarMicrotasks();

    expect(tempoReal.juntados("admin-inicio-pedidos")).toHaveLength(0);
  });

  it("callback aoMudarPedido disparado apos encerrado nao agenda nova leitura", async () => {
    await act(async () => raiz.render(<Sonda ativo />));
    await passar(250);
    const ouvinte = h.ouvintesCapturados.at(-1)!;
    expect(ouvinte).toBeTypeOf("function");

    await act(async () => raiz.render(<Sonda ativo={false} />));
    const antes = h.chamadas;

    await act(async () => {
      ouvinte();
    });
    await passar(2000);
    expect(h.chamadas).toBe(antes);
  });
});
