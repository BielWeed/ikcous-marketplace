// @vitest-environment jsdom
//
// Quando o banco estoura o tempo (o Supabase corta a consulta de quem está
// logado aos 8 s: SQLSTATE 57014, "canceling statement due to statement
// timeout", HTTP 500 com `code` no corpo), o painel NÃO pode:
//  - repetir a mesma consulta pesada (repetir só gasta mais banco de uma loja
//    que já está lenta: 3 relatórios de 8 s cabiam no prazo de 20 s da tela);
//  - culpar a internet da lojista: a frase diz que a tela demorou demais.
// Os outros erros seguem como sempre (rede caída e 5xx: 4 tentativas, frase de hoje).
const mockRpc = vi.fn();
const mockGetSession = vi.fn();
const mockRefreshSession = vi.fn();

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: (...args: unknown[]) => mockRpc(...args),
    auth: {
      getSession: (...args: unknown[]) => mockGetSession(...args),
      refreshSession: (...args: unknown[]) => mockRefreshSession(...args),
    },
  },
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isAdmin: true }),
}));

vi.mock("@/lib/dataVault", () => ({
  DataVault: {
    init: vi.fn().mockResolvedValue({
      getById: vi.fn().mockResolvedValue(null),
      put: vi.fn().mockResolvedValue(undefined),
    }),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { clearAnalyticsCache, useAnalytics } from "@/hooks/useAnalytics";

type FetchResumo = (forceRefresh?: boolean) => Promise<unknown>;

function Sonda({
  aoCapturar,
}: Readonly<{ aoCapturar: (fn: FetchResumo) => void }>) {
  const { fetchExecutiveSummary, error } = useAnalytics();
  useEffect(() => {
    aoCapturar(fetchExecutiveSummary);
  }, [fetchExecutiveSummary, aoCapturar]);
  return <p data-testid="erro">{error ?? ""}</p>;
}

const FRASE_DO_TEMPO_ESGOTADO =
  "A loja está com muitos dados e essa tela demorou demais. Volte daqui a pouco.";

const tempoEsgotadoDoBanco = {
  data: null,
  error: {
    code: "57014",
    message: "canceling statement due to statement timeout",
    details: null,
    hint: null,
  },
};

describe("useAnalytics: o banco estoura o tempo", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let buscar!: FetchResumo;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(new Date("2026-12-02T15:00:00Z"));
    clearAnalyticsCache();
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockRpc.mockReset();
    mockGetSession.mockReset();
    mockRefreshSession.mockReset();
    mockGetSession.mockResolvedValue({
      data: { session: { access_token: "token-de-teste" } },
    });
    mockRefreshSession.mockResolvedValue({ data: { session: null } });
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
    await act(async () => {
      raiz.render(
        <Sonda
          aoCapturar={(fn) => {
            buscar = fn;
          }}
        />,
      );
    });
  });

  afterEach(async () => {
    await act(async () => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function dispararEEsperar(ms: number) {
    const estado: { pronto: boolean; valor?: unknown } = { pronto: false };
    await act(async () => {
      void buscar(true).then((valor) => {
        estado.pronto = true;
        estado.valor = valor;
      });
      await vi.advanceTimersByTimeAsync(ms);
    });
    return estado;
  }

  const frase = () =>
    hospedeiro.querySelector('[data-testid="erro"]')?.textContent ?? "";

  it("57014 (tempo do banco esgotado) chama o banco UMA vez só e não repete", async () => {
    mockRpc.mockResolvedValue(tempoEsgotadoDoBanco);
    const busca = await dispararEEsperar(10_000);
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(busca.pronto).toBe(true);
    expect(busca.valor).toBeNull();
  });

  it("57014 diz a verdade: a tela demorou demais, sem culpar a conexão", async () => {
    mockRpc.mockResolvedValue(tempoEsgotadoDoBanco);
    await dispararEEsperar(10_000);
    expect(frase()).toBe(FRASE_DO_TEMPO_ESGOTADO);
    expect(frase()).not.toMatch(/conex/i);
  });

  it("só o texto 'canceling statement due to statement timeout' (sem código) também não repete", async () => {
    mockRpc.mockResolvedValue({
      data: null,
      error: {
        message: "canceling statement due to statement timeout",
      },
    });
    await dispararEEsperar(10_000);
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(frase()).toBe(FRASE_DO_TEMPO_ESGOTADO);
  });

  it("a RPC que LANÇA o tempo esgotado também não repete", async () => {
    mockRpc.mockRejectedValue({
      code: "57014",
      message: "canceling statement due to statement timeout",
    });
    await dispararEEsperar(10_000);
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(frase()).toBe(FRASE_DO_TEMPO_ESGOTADO);
  });

  it("rede caída (sem código nem status) segue com 4 tentativas e a frase de hoje", async () => {
    mockRpc.mockResolvedValue({
      data: null,
      error: { message: "TypeError: Failed to fetch" },
    });
    const busca = await dispararEEsperar(3500);
    expect(mockRpc).toHaveBeenCalledTimes(4);
    expect(busca.pronto).toBe(true);
    expect(frase()).toBe(
      "Sem conexão com o servidor. Verifique sua internet e tente de novo.",
    );
  });

  it("a RPC que LANÇA erro de rede (não é tempo esgotado) também segue com 4 tentativas", async () => {
    mockRpc.mockRejectedValue(new TypeError("Failed to fetch"));
    const busca = await dispararEEsperar(3500);
    expect(mockRpc).toHaveBeenCalledTimes(4);
    expect(busca.pronto).toBe(true);
  });

  it("erro 500 de outra natureza segue com 4 tentativas e a frase genérica de hoje", async () => {
    mockRpc.mockResolvedValue({
      data: null,
      error: { code: "XX000", status: 500, message: "boom" },
    });
    const busca = await dispararEEsperar(3500);
    expect(mockRpc).toHaveBeenCalledTimes(4);
    expect(busca.pronto).toBe(true);
    expect(frase()).toBe(
      "Não foi possível carregar o resumo do painel agora. Tente atualizar a página; se continuar, tente mais tarde.",
    );
  });
});
