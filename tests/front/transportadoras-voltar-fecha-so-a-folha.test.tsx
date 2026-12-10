// @vitest-environment jsdom
//
// Defeito 3 (TransportadorasCard / CartaoDoProvedor): com a folha de uma
// transportadora aberta, o botão Voltar do celular saía de "Entrega e frete"
// ou acionava a guarda de saída do painel ("Descartar alterações?"). Agora o
// próprio CartaoDoProvedor registra `useVoltarFechaAFolha(..., true)`
// (antesDaGuarda = true): o Voltar fecha só a folha, devolve o foco e preserva
// a tela e o rascunho.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { consumirVoltarDaFolhaAntesDaGuarda } from "@/hooks/useVoltarFechaAFolha";

const { invoke, descartarCache } = vi.hoisted(() => ({
  invoke: vi.fn(),
  descartarCache: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => Promise.resolve({ data: [], error: null }),
    }),
    functions: {
      invoke: (...args: unknown[]) => invoke(...(args as [unknown, unknown])),
    },
  },
}));

vi.mock("@/lib/revisao-do-frete", () => ({
  descartarCacheDeFreteDoNavegador: () => descartarCache(),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const RESPOSTA_CONFIG = {
  success: true,
  modo: "multi",
  ligados: ["melhor_envio"],
  provedores: {
    melhor_envio: {
      tem_chave: true,
      sandbox: false,
      servicos: null,
      contato_email: "tecnico@loja-ficticia.com.br",
    },
    superfrete: { tem_chave: false, sandbox: false, servicos: null },
    frenet: { tem_chave: false, sandbox: false, servicos: null },
  },
};

function esperar(ms = 0): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("TransportadorasCard — Voltar do celular fecha só a folha do provedor", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let telaSuja: boolean;
  let guardaDeSaidaDisparou: number;
  let navegacoesDoApp: string[];
  const ouvintes: Array<(evento: PopStateEvent) => void> = [];

  const telaDoHistorico = () =>
    `${globalThis.history.state?.view}|${globalThis.location.pathname}`;

  beforeEach(() => {
    vi.clearAllMocks();
    telaSuja = false;
    guardaDeSaidaDisparou = 0;
    navegacoesDoApp = [];
    invoke.mockImplementation(
      async (_fn: unknown, opcoes: { body?: { action?: string } }) => ({
        data:
          opcoes?.body?.action === "ler_configuracao_frete"
            ? RESPOSTA_CONFIG
            : { success: true },
        error: null,
      }),
    );

    globalThis.history.replaceState(
      { view: "admin-settings" },
      "",
      "/admin-settings",
    );
    globalThis.history.pushState(
      { view: "admin-shipping" },
      "",
      "/admin-shipping",
    );

    // Simula o ouvinte do App registrado ANTES da folha (como no navegador real):
    // consulta `consumirVoltarDaFolhaAntesDaGuarda` antes da guarda de dirty e da
    // navegação (`src/App.tsx`).
    let telaMostrada = telaDoHistorico();
    const ouvinteDoApp = (evento: PopStateEvent) => {
      if (consumirVoltarDaFolhaAntesDaGuarda(evento)) return;
      if (telaSuja) {
        guardaDeSaidaDisparou += 1;
        return;
      }
      const alvo = telaDoHistorico();
      if (alvo === telaMostrada) return;
      telaMostrada = alvo;
      navegacoesDoApp.push(alvo);
    };
    ouvintes.push(ouvinteDoApp);
    globalThis.addEventListener("popstate", ouvinteDoApp, true);

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    for (const ouvir of ouvintes.splice(0)) {
      globalThis.removeEventListener("popstate", ouvir, true);
    }
    vi.restoreAllMocks();
  });

  async function montar() {
    const { TransportadorasSection } = await import(
      "@/components/admin/settings/TransportadorasCard"
    );
    await act(async () => {
      raiz.render(
        <TransportadorasSection
          onDirtyMudou={(sujo) => {
            telaSuja = sujo;
          }}
        />,
      );
    });
    await act(async () => {
      await esperar(0);
    });
  }

  function botaoDoProvedor(nome: string): HTMLButtonElement {
    const botao = hospedeiro.querySelector<HTMLButtonElement>(
      `button[aria-label="${nome}"]`,
    );
    expect(botao, nome).not.toBeNull();
    return botao!;
  }

  function folha(): HTMLElement | null {
    return document.querySelector<HTMLElement>('[role="dialog"]');
  }

  async function apertarVoltar() {
    await act(async () => {
      globalThis.history.back();
      await esperar(60);
    });
    await act(async () => {
      await esperar(80);
    });
  }

  it("com a folha aberta, Voltar fecha só a folha, devolve o foco e não sai de Entrega e frete", async () => {
    await montar();
    const gatilho = botaoDoProvedor("Melhor Envio");
    const tamanhoAntes = globalThis.history.length;

    await act(async () => {
      gatilho.focus();
      gatilho.click();
    });
    expect(folha()).not.toBeNull();
    expect(globalThis.history.length).toBe(tamanhoAntes + 1);
    expect(globalThis.history.state).toMatchObject({
      view: "admin-shipping",
      folhaDePolitica: true,
    });
    expect(globalThis.location.pathname).toBe("/admin-shipping");

    await apertarVoltar();

    expect(folha()).toBeNull();
    expect(globalThis.location.pathname).toBe("/admin-shipping");
    expect(globalThis.history.state).toEqual({ view: "admin-shipping" });
    expect(navegacoesDoApp).toEqual([]);
    expect(guardaDeSaidaDisparou).toBe(0);
    expect(document.activeElement).toBe(gatilho);

    // Entrada da folha já foi consumida: o próximo Voltar sai normalmente.
    await apertarVoltar();
    expect(navegacoesDoApp).toEqual(["admin-settings|/admin-settings"]);
  });

  it("com chave digitada na folha (tela dirty), Voltar fecha só a folha sem disparar a guarda de descarte e preserva o rascunho", async () => {
    await montar();
    const gatilho = botaoDoProvedor("Frenet");

    await act(async () => {
      gatilho.focus();
      gatilho.click();
    });
    const campoChave = folha()!.querySelector<HTMLInputElement>(
      'input[type="password"]',
    )!;
    expect(campoChave).not.toBeNull();
    const setter = Object.getOwnPropertyDescriptor(
      globalThis.HTMLInputElement.prototype,
      "value",
    )?.set;
    await act(async () => {
      setter?.call(campoChave, "chave-rascunho-ficticia");
      campoChave.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(telaSuja).toBe(true);

    await apertarVoltar();

    expect(folha()).toBeNull();
    expect(guardaDeSaidaDisparou).toBe(0);
    expect(navegacoesDoApp).toEqual([]);
    expect(globalThis.location.pathname).toBe("/admin-shipping");

    // Reabrindo a folha, a chave digitada continua preservada.
    await act(async () => {
      gatilho.focus();
      gatilho.click();
    });
    expect(
      folha()!.querySelector<HTMLInputElement>('input[type="password"]')?.value,
    ).toBe("chave-rascunho-ficticia");
  });

  it("fechar pelo X com tela dirty devolve a entrada sem disparar a guarda de saída", async () => {
    await montar();
    telaSuja = true;

    await act(async () => {
      botaoDoProvedor("Melhor Envio").click();
    });
    expect(folha()).not.toBeNull();

    const botaoFechar = folha()!.querySelector<HTMLButtonElement>(
      '[aria-label="Fechar"]',
    )!;
    await act(async () => {
      botaoFechar.click();
      await esperar(80);
    });

    expect(folha()).toBeNull();
    expect(guardaDeSaidaDisparou).toBe(0);
    expect(navegacoesDoApp).toEqual([]);
    expect(globalThis.history.state).toEqual({ view: "admin-shipping" });
  });
});
