// @vitest-environment jsdom
/**
 * Defeito 1 da atualização do app instalado:
 * 1) `AdminArea` mantinha as 5 abas principais (nos dois ramos de
 *    `isTransitionSupported`) e `admin-crm` montadas no DOM sem passar
 *    `telaAtiva` para `LocalErrorBoundary`. Se uma aba falhava no chunk, a
 *    lojista clicava em "Tentar de novo" e mudava para outra tela (ex.: novo
 *    cupom em `admin-coupon-form` ou ficha em `admin-user-detail`), a sonda /
 *    ciclo do SW da aba oculta não era cancelado e recarregava o app por cima
 *    do trabalho em andamento.
 * 2) Mesmo fora do cancelamento por `telaAtiva`, `tentarDeNovoAbaQueNaoBaixou`
 *    e `recuperarPorCicloDoSW` não podem recarregar sobre `adminDirty: true`,
 *    mantendo intacta a recuperação explícita em `TELAS_DE_COMPRA` sem
 *    operação sensível (T28-01).
 */
import { definirEstadoDaAtualizacao } from "@/lib/atualizacao/estado-da-atualizacao";
import { useInstaladorNoPontoDeParada } from "@/lib/atualizacao/instalador";
import { limparRecargaPendente } from "@/lib/atualizacao/recarga-pendente";
import { definirAvaliadorDeMomentoSeguro } from "@/lib/atualizacao/veto-de-recarga";
import {
  CHAVE_RECARGAS_DE_ABA_QUE_FALHOU,
  tentarDeNovoAbaQueNaoBaixou,
} from "@/lib/recarga-de-aba-que-falhou";
import type { View } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const FALHA_DE_CHUNK =
  "Failed to fetch dynamically imported module: https://loja.test/assets/AdminTab-v1.js";

const h = vi.hoisted(() => ({
  falhar: new Set<string>(),
}));

vi.mock("framer-motion", async () => {
  const React = await import("react");
  const PROPS_DE_ANIMACAO = new Set([
    "initial",
    "animate",
    "exit",
    "transition",
    "variants",
    "custom",
  ]);
  const criar = (tag: string) =>
    function DubleDeMotion({ children, ...resto }: Record<string, unknown>) {
      const limpo = Object.fromEntries(
        Object.entries(resto).filter(
          ([chave]) => !PROPS_DE_ANIMACAO.has(chave),
        ),
      );
      return React.createElement(tag, limpo, children as React.ReactNode);
    };
  const cache = new Map<string, unknown>();
  const motion = new Proxy({} as Record<string, unknown>, {
    get: (_alvo, tag) => {
      if (typeof tag !== "string") return undefined;
      if (!cache.has(tag)) cache.set(tag, criar(tag));
      return cache.get(tag);
    },
  });
  function AnimatePresence({ children }: { readonly children?: unknown }) {
    return React.createElement(
      React.Fragment,
      null,
      children as React.ReactNode,
    );
  }
  return { motion, AnimatePresence, useReducedMotion: () => true };
});

vi.mock("@/components/layouts/AdminLayout", () => ({
  AdminLayout: ({ children }: { readonly children?: React.ReactNode }) => (
    <>{children}</>
  ),
}));

function criarViewFalhavel(id: string) {
  return function ViewDeTeste() {
    if (h.falhar.has(id)) {
      throw new TypeError(FALHA_DE_CHUNK);
    }
    return <div data-testid={id} />;
  };
}

vi.mock("@/views/admin/AdminDashboardView", () => ({
  AdminDashboardView: criarViewFalhavel("admin-dashboard"),
}));
vi.mock("@/views/admin/AdminProductsView", () => ({
  AdminProductsView: criarViewFalhavel("admin-products"),
}));
vi.mock("@/views/admin/AdminOrdersView", () => ({
  AdminOrdersView: criarViewFalhavel("admin-orders"),
}));
vi.mock("@/views/admin/AdminCustomersView", () => ({
  AdminCustomersView: criarViewFalhavel("admin-customers"),
}));
vi.mock("@/views/admin/AdminSettingsView", () => ({
  AdminSettingsView: criarViewFalhavel("admin-settings"),
}));
vi.mock("@/views/admin/AdminCrmView", () => ({
  AdminCrmView: criarViewFalhavel("admin-crm"),
}));
vi.mock("@/views/admin/AdminCouponFormView", () => ({
  AdminCouponFormView: () => <div data-testid="admin-coupon-form" />,
}));
vi.mock("@/views/admin/AdminUserDetailView", () => ({
  AdminUserDetailView: () => <div data-testid="admin-user-detail" />,
}));

import { AdminArea } from "@/components/layouts/AdminArea";

function criarStorage(): Storage {
  const armazem = new Map<string, string>();
  return {
    getItem: (chave: string) => armazem.get(chave) ?? null,
    setItem: (chave: string, valor: string) => {
      armazem.set(chave, String(valor));
    },
    removeItem: (chave: string) => {
      armazem.delete(chave);
    },
    clear: () => armazem.clear(),
    key: () => null,
    get length() {
      return armazem.size;
    },
  } as Storage;
}

function deferred<T>() {
  let resolve!: (valor: T) => void;
  let reject!: (erro: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function respostaDeVersaoValida(): Response {
  return new Response(JSON.stringify({ version: "2.0.0-sha.novo" }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function criarSwFalso(opcoes: {
  comWaiting: boolean;
  update?: () => Promise<void>;
}) {
  const ouvintes = new Set<() => void>();
  const postMessage = vi.fn(() => {
    for (const ouvinte of [...ouvintes]) ouvinte();
  });
  const registro = {
    waiting: opcoes.comWaiting ? { postMessage } : null,
    update: vi.fn(async () => {
      if (opcoes.update) return opcoes.update();
    }),
  };
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      getRegistration: async () => registro,
      addEventListener: (_tipo: string, fn: () => void) => ouvintes.add(fn),
      removeEventListener: (_tipo: string, fn: () => void) =>
        ouvintes.delete(fn),
    },
  });
  return { registro, postMessage };
}

function InstaladorDeProva({
  view,
  adminDirty,
}: {
  readonly view: string;
  readonly adminDirty: boolean;
}) {
  useInstaladorNoPontoDeParada({
    ativo: false,
    modo: "instalar",
    alvo: "2.0.0-sha.novo",
    origem: "1.0.0-sha.velho",
    versaoNova: "2.0.0",
    view,
    adminDirty,
    instalar: vi.fn(),
    gracaDeInicializacaoMs: 0,
  });
  return null;
}

const ABAS_PRINCIPAIS: ReadonlyArray<View> = [
  "admin-dashboard",
  "admin-products",
  "admin-orders",
  "admin-customers",
  "admin-settings",
];

describe("AdminArea — telaAtiva cancela recarga de aba oculta e adminDirty veta recarga", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let onLineOriginal: boolean;
  const reloadEspiao = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.stubGlobal("localStorage", criarStorage());
    vi.stubGlobal("sessionStorage", criarStorage());
    h.falhar.clear();
    reloadEspiao.mockReset();
    onLineOriginal = navigator.onLine;
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      get: () => true,
    });
    Object.defineProperty(window, "location", {
      configurable: true,
      value: {
        ...window.location,
        pathname: "/admin",
        search: "",
        reload: reloadEspiao,
        replace: vi.fn(),
      },
    });
    Reflect.deleteProperty(navigator, "serviceWorker");
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    definirAvaliadorDeMomentoSeguro(null);
    limparRecargaPendente();
    definirEstadoDaAtualizacao({ fase: "nenhuma", versaoNova: null });
    Reflect.deleteProperty(navigator, "serviceWorker");
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      get: () => onLineOriginal,
    });
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function drenarMicrotasks() {
    await act(async () => {
      for (let i = 0; i < 16; i++) await Promise.resolve();
    });
  }

  async function renderizarAdmin(
    currentView: View,
    isTransitionSupported: boolean,
  ) {
    await act(async () => {
      raiz.render(
        <AdminArea
          currentView={currentView}
          onNavigate={vi.fn()}
          selectedProductId={null}
          setIsAdminDirty={vi.fn()}
          setBackOverride={vi.fn()}
          handleAdminUserDetailBack={vi.fn()}
          backOverride={null}
          isTransitionSupported={isTransitionSupported}
        />,
      );
    });
    await drenarMicrotasks();
  }

  function botaoTentarDeNovo(): HTMLButtonElement | undefined {
    return [...hospedeiro.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Tentar de novo"),
    ) as HTMLButtonElement | undefined;
  }

  function recargasGastas(): number {
    const cru = sessionStorage.getItem(CHAVE_RECARGAS_DE_ABA_QUE_FALHOU);
    return cru ? (JSON.parse(cru) as { count: number }).count : 0;
  }

  it.each(
    ABAS_PRINCIPAIS.flatMap((aba) => [
      [aba, true] as const,
      [aba, false] as const,
    ]),
  )(
    "aba %s (isTransitionSupported=%s): sair para admin-coupon-form cancela 'Tentar de novo' em voo e não recarrega por cima",
    async (abaQueFalhou, isTransitionSupported) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => respostaDeVersaoValida()),
      );
      h.falhar.add(abaQueFalhou);

      await renderizarAdmin(abaQueFalhou, isTransitionSupported);
      const botao = botaoTentarDeNovo();
      expect(botao).toBeDefined();

      // Segura a sonda do clique em "Tentar de novo" (simulando 3G lento).
      const sondaDoClique = deferred<Response>();
      const buscar = vi.fn(() => sondaDoClique.promise);
      vi.stubGlobal("fetch", buscar);

      await act(async () => {
        botao?.click();
      });
      await drenarMicrotasks();
      expect(buscar).toHaveBeenCalledTimes(1);
      expect(reloadEspiao).not.toHaveBeenCalled();

      // Enquanto a sonda ainda corre, a lojista troca para o formulário de cupom.
      await renderizarAdmin("admin-coupon-form", isTransitionSupported);
      expect(
        hospedeiro.querySelector('[data-testid="admin-coupon-form"]'),
      ).not.toBeNull();

      // A sonda atrasada da aba oculta finalmente responde com rede boa.
      sondaDoClique.resolve(respostaDeVersaoValida());
      await drenarMicrotasks();

      expect(reloadEspiao).not.toHaveBeenCalled();
      expect(recargasGastas()).toBe(0);
    },
  );

  it("admin-crm mantido montado durante admin-user-detail cancela 'Tentar de novo' ao abrir a ficha", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => respostaDeVersaoValida()),
    );
    h.falhar.add("admin-crm");

    await renderizarAdmin("admin-crm", false);
    const botao = botaoTentarDeNovo();
    expect(botao).toBeDefined();

    const sondaDoClique = deferred<Response>();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => sondaDoClique.promise),
    );

    await act(async () => {
      botao?.click();
    });
    await drenarMicrotasks();

    // Vai para a ficha do cliente (o CRM continua montado com `hidden`).
    await renderizarAdmin("admin-user-detail", false);
    expect(
      hospedeiro.querySelector('[data-testid="admin-user-detail"]'),
    ).not.toBeNull();

    sondaDoClique.resolve(respostaDeVersaoValida());
    await drenarMicrotasks();

    expect(reloadEspiao).not.toHaveBeenCalled();
    expect(recargasGastas()).toBe(0);
  });

  it("controle positivo: permanecendo na aba ativa que falhou, 'Tentar de novo' recarrega normalmente", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => respostaDeVersaoValida()),
    );
    h.falhar.add("admin-settings");

    await renderizarAdmin("admin-settings", false);
    const botao = botaoTentarDeNovo();
    expect(botao).toBeDefined();

    await act(async () => {
      botao?.click();
    });
    await drenarMicrotasks();

    expect(reloadEspiao).toHaveBeenCalledTimes(1);
    expect(recargasGastas()).toBe(1);
  });

  it("com adminDirty=true no instalador, tentarDeNovoAbaQueNaoBaixou veta SKIP_WAITING e reload sem gastar a guarda", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => respostaDeVersaoValida()),
    );
    const { postMessage } = criarSwFalso({ comWaiting: true });

    await act(async () => {
      raiz.render(
        <InstaladorDeProva view="admin-coupon-form" adminDirty={true} />,
      );
    });

    const resultadoComSujo = await tentarDeNovoAbaQueNaoBaixou();
    expect(resultadoComSujo).toBe("pagina-ficou");
    expect(postMessage).not.toHaveBeenCalled();
    expect(reloadEspiao).not.toHaveBeenCalled();
    expect(recargasGastas()).toBe(0);

    // Controle positivo (T28-01 preservado): sem trabalho sujo, mesmo em tela
    // de compra (checkout), a recuperação explícita ativa o SW e recarrega.
    await act(async () => {
      raiz.render(<InstaladorDeProva view="checkout" adminDirty={false} />);
    });

    const promessaLivre = tentarDeNovoAbaQueNaoBaixou();
    await drenarMicrotasks();
    expect(postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
    expect(reloadEspiao).toHaveBeenCalledTimes(1);
    expect(recargasGastas()).toBe(1);

    vi.runAllTimers();
    await promessaLivre;
  });

  it("se adminDirty virar true durante o update() do SW, não envia SKIP_WAITING nem recarrega no fallback", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => respostaDeVersaoValida()),
    );
    const updatePendente = deferred<void>();
    const { registro, postMessage } = criarSwFalso({
      comWaiting: false,
      update: async () => {
        await updatePendente.promise;
        registro.waiting = { postMessage };
      },
    });

    await act(async () => {
      raiz.render(<InstaladorDeProva view="admin-orders" adminDirty={false} />);
    });

    const tentativa = tentarDeNovoAbaQueNaoBaixou();
    await drenarMicrotasks();
    expect(registro.update).toHaveBeenCalledTimes(1);

    // A lojista começa a editar um formulário antes de o update() terminar.
    await act(async () => {
      raiz.render(
        <InstaladorDeProva view="admin-coupon-form" adminDirty={true} />,
      );
    });

    updatePendente.resolve();
    const resultado = await tentativa;

    expect(resultado).toBe("pagina-ficou");
    expect(postMessage).not.toHaveBeenCalled();
    expect(reloadEspiao).not.toHaveBeenCalled();
  });
});
