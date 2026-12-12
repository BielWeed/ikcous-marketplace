// @vitest-environment jsdom
//
// Nova vitrine personalizada — proteção contra duplicata após resposta perdida:
//   - o código (`custom_<ms>`) nasce uma vez quando a janela "Nova vitrine"
//     abre e é reaproveitado nas tentativas seguintes após falha de rede;
//   - se a releitura do servidor já trouxe esse código em `homeSections`,
//     o segundo clique apenas fecha a janela sem gravar de novo;
//   - abrir a janela de novo gera outro código (inclusive no mesmo milissegundo).
import { act, createElement } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type Secao = {
  id: string;
  title: string;
  active: boolean;
  maxItems?: number;
  productIds?: string[];
  isCustom?: boolean;
};

const secaoLancamentos: Secao = {
  id: "new_arrivals",
  title: "Últimos Lançamentos",
  active: true,
  maxItems: 6,
  productIds: [],
  isCustom: false,
};
const secaoOfertas: Secao = {
  id: "offers",
  title: "Ofertas Imperdíveis",
  active: true,
  maxItems: 6,
  productIds: [],
  isCustom: false,
};

let configDaLoja: { homeSections?: Secao[] } = {};
const updateConfig = vi.fn(
  async (_updates: { homeSections: Secao[] }, _opcoes?: unknown) => true,
);

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: configDaLoja, updateConfig }),
}));
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ products: [] }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => false,
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const { AdminCarouselsView } = await import("@/views/admin/AdminCarouselsView");

let raiz: Root;
let hospedeiro: HTMLDivElement;

const esperar = (ms = 0) => new Promise<void>((r) => setTimeout(r, ms));

async function montar() {
  await act(async () => {
    raiz.render(createElement(AdminCarouselsView, { onNavigate: vi.fn() }));
  });
}

const painel = () => document.querySelector<HTMLElement>('[role="dialog"]');
const campoTitulo = () =>
  painel()?.querySelector<HTMLInputElement>("#titulo-da-nova-vitrine") ?? null;

const botaoComTexto = (texto: string, raizBusca: ParentNode = document) => {
  const achado = Array.from(
    raizBusca.querySelectorAll<HTMLElement>("button"),
  ).find((b) => b.textContent?.trim() === texto);
  if (!achado) throw new Error(`sem botão "${texto}"`);
  return achado;
};

async function clicar(el: HTMLElement) {
  await act(async () => {
    el.click();
    await esperar(0);
  });
}

async function digitarTitulo(valor: string) {
  const input = campoTitulo();
  expect(input).not.toBeNull();
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set;
    setter?.call(input, valor);
    input?.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function abrirNovaVitrine() {
  await clicar(botaoComTexto("Nova vitrine", hospedeiro));
}

async function clicarCriar() {
  await clicar(botaoComTexto("Criar vitrine", painel() as HTMLElement));
}

const secoesDaChamada = (indice: number) =>
  (updateConfig.mock.calls.at(indice)?.[0] as { homeSections: Secao[] })
    .homeSections;

const codigoDaChamada = (indice: number) => secoesDaChamada(indice).at(-1)?.id;

beforeEach(() => {
  vi.clearAllMocks();
  updateConfig.mockReset();
  updateConfig.mockResolvedValue(true);
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
  configDaLoja = {
    homeSections: [secaoLancamentos, secaoOfertas],
  };
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("AdminCarouselsView: nova vitrine após resposta perdida", () => {
  it("repetir Criar após falha usa o mesmo código", async () => {
    let agora = 1_700_000_001_000;
    vi.spyOn(Date, "now").mockImplementation(() => agora);
    updateConfig.mockResolvedValueOnce(false).mockResolvedValueOnce(true);

    await montar();
    await abrirNovaVitrine();
    await digitarTitulo("Kits de Natal");

    await clicarCriar();
    expect(updateConfig).toHaveBeenCalledTimes(1);
    expect(painel()).not.toBeNull();
    const primeiroCodigo = codigoDaChamada(0);
    expect(primeiroCodigo).toMatch(/^custom_\d+$/);

    // O relógio avança entre a falha de rede e a nova tentativa.
    agora += 5_000;
    await clicarCriar();

    expect(updateConfig).toHaveBeenCalledTimes(2);
    expect(codigoDaChamada(1)).toBe(primeiroCodigo);
    expect(painel()).toBeNull();
  });

  it("com código já em homeSections, segundo clique só fecha", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_700_000_002_000);
    updateConfig.mockResolvedValueOnce(false);

    await montar();
    await abrirNovaVitrine();
    await digitarTitulo("Kits de Natal");

    // 1ª tentativa perde a resposta, mas o servidor gravou e a releitura chega.
    await clicarCriar();
    expect(updateConfig).toHaveBeenCalledTimes(1);
    expect(painel()).not.toBeNull();

    const gravadasNoServidor = secoesDaChamada(0);
    configDaLoja = { homeSections: gravadasNoServidor };
    await montar();
    expect(painel()).not.toBeNull();

    await clicarCriar();
    expect(updateConfig).toHaveBeenCalledTimes(1);
    expect(painel()).toBeNull();

    await act(async () => {
      await esperar(20);
    });
    await abrirNovaVitrine();
    expect(campoTitulo()?.value).toBe("");
  });

  it("abrir a janela de novo gera outro código", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_700_000_003_000);
    updateConfig.mockImplementation(async (updates) => {
      configDaLoja = updates;
      return true;
    });

    await montar();
    await abrirNovaVitrine();
    await digitarTitulo("Coleção Verão");
    await clicarCriar();
    await montar();
    expect(painel()).toBeNull();

    await act(async () => {
      await esperar(20);
    });
    await abrirNovaVitrine();
    await digitarTitulo("Coleção Inverno");
    await clicarCriar();

    expect(updateConfig).toHaveBeenCalledTimes(2);
    const primeiroCodigo = codigoDaChamada(0);
    const segundoCodigo = codigoDaChamada(1);
    expect(primeiroCodigo).toMatch(/^custom_\d+$/);
    expect(segundoCodigo).toMatch(/^custom_\d+$/);
    expect(segundoCodigo).not.toBe(primeiroCodigo);
    expect(configDaLoja.homeSections?.map((s) => s.title)).toEqual([
      "Últimos Lançamentos",
      "Ofertas Imperdíveis",
      "Coleção Verão",
      "Coleção Inverno",
    ]);
  });

  it("fechar no Cancelar e reabrir gera outro código", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_700_000_004_000);
    updateConfig.mockResolvedValueOnce(false).mockResolvedValueOnce(true);

    await montar();
    await abrirNovaVitrine();
    await digitarTitulo("Kits de Natal");
    await clicarCriar();
    expect(updateConfig).toHaveBeenCalledTimes(1);
    expect(painel()).not.toBeNull();

    await clicar(botaoComTexto("Cancelar", painel() as HTMLElement));
    expect(painel()).toBeNull();

    await act(async () => {
      await esperar(20);
    });
    await abrirNovaVitrine();
    await clicarCriar();

    expect(updateConfig).toHaveBeenCalledTimes(2);
    expect(codigoDaChamada(1)).not.toBe(codigoDaChamada(0));
  });
});
