// @vitest-environment jsdom
//
// Defeito 2 (`StoreContext.updateConfig`): após confirmar entrega ou pagamento,
// `entregaLocalLiberada` e `pagamentoNaEntregaLiberado` não eram recalculados
// em memória nem no cache offline (`DataVault`). As liberações precisam vir da
// linha devolvida pelo banco (`liberacoesDaLinha`), só quando a linha traz as
// colunas.
import { act, useEffect, useRef } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StoreProvider, useStore } from "@/contexts/StoreContext";
import type { StoreConfig } from "@/types";

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isAdmin: true, loading: false, user: { id: "admin-1" } }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));

const { linhaDaLoja, rpcResultado, cofrePut } = vi.hoisted(() => ({
  cofrePut: vi.fn().mockResolvedValue(undefined),
  linhaDaLoja: { valor: {} as Record<string, unknown> },
  rpcResultado: { data: null as unknown, error: null as unknown },
}));

vi.mock("@/lib/dataVault", () => ({
  DataVault: {
    init: vi.fn().mockResolvedValue({
      getById: vi.fn().mockResolvedValue(null),
      getAll: vi.fn().mockResolvedValue([]),
      put: cofrePut,
      replaceAll: vi.fn().mockResolvedValue(undefined),
      setLastSync: vi.fn().mockResolvedValue(undefined),
      clear: vi.fn().mockResolvedValue(undefined),
    }),
  },
}));
vi.mock("@/lib/realtimeSyncEngine", () => ({
  RealtimeSyncEngine: {
    start: vi.fn(() => () => {}),
    onSync: vi.fn(() => () => {}),
  },
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), loading: vi.fn() },
}));

function consultaEncadeada(resultado: { data: unknown; error: unknown }) {
  const alvo: unknown = () => consultaEncadeada(resultado);
  return new Proxy(alvo as () => unknown, {
    get(_t, prop) {
      if (prop === "then") {
        return (resolve: (v: unknown) => void) => resolve(resultado);
      }
      return () => consultaEncadeada(resultado);
    },
    apply() {
      return consultaEncadeada(resultado);
    },
  });
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) =>
      consultaEncadeada(
        tabela === "store_config" || tabela === "v_store_config"
          ? { data: linhaDaLoja.valor, error: null }
          : { data: [], error: null },
      ),
    rpc: () => consultaEncadeada(rpcResultado),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type UpdateConfigFn = (
  updates: Partial<StoreConfig>,
  options?: Record<string, unknown>,
) => Promise<boolean>;

const visto: {
  config: StoreConfig | null;
  updateConfig: UpdateConfigFn | null;
} = { config: null, updateConfig: null };

function Capturador() {
  const { config, updateConfig } = useStore();
  const ref = useRef(visto);
  useEffect(() => {
    ref.current.config = config;
    ref.current.updateConfig = updateConfig as UpdateConfigFn;
  });
  return null;
}

function linhaBase(): Record<string, unknown> {
  return {
    id: 1,
    free_shipping_min: 0,
    shipping_fee: 15,
    whatsapp_number: "34999999999",
    share_text: "Olha que achei na loja!",
    business_hours: null,
    enable_reviews: true,
    enable_coupons: true,
    theme_mode: "light",
    real_time_sales_alerts: true,
    push_marketing_enabled: false,
    origin_cep: "38500-000",
    shipping_provider: "flat_fee",
    enabled_shipping_methods: ["sedex", "pac", "store-pickup"],
    shipping_coverage: "local",
    local_delivery_fee: 10,
    local_cep_range: "",
    store_address: "Rua Fictícia de Teste, 100 — Centro",
  };
}

async function drenar() {
  await act(async () => {
    for (let i = 0; i < 25; i++) await Promise.resolve();
  });
}

describe("StoreContext.updateConfig — recalcula liberações em memória e no cache", () => {
  let raiz: Root | undefined;
  let hospedeiro: HTMLDivElement | undefined;

  async function montar(linha: Record<string, unknown>) {
    linhaDaLoja.valor = linha;
    visto.config = null;
    visto.updateConfig = null;
    rpcResultado.data = null;
    rpcResultado.error = null;
    const caixa = document.createElement("div");
    document.body.appendChild(caixa);
    const raizNova = createRoot(caixa);
    hospedeiro = caixa;
    raiz = raizNova;
    await act(async () => {
      raizNova.render(
        <StoreProvider>
          <Capturador />
        </StoreProvider>,
      );
    });
    await drenar();
    cofrePut.mockClear();
  }

  async function gravar(updates: Partial<StoreConfig>) {
    let ok: boolean | undefined;
    await act(async () => {
      ok = await visto.updateConfig!(updates);
    });
    await drenar();
    return ok;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    if (raiz) {
      const aDesmontar = raiz;
      act(() => {
        aDesmontar.unmount();
      });
    }
    hospedeiro?.remove();
    raiz = undefined;
    hospedeiro = undefined;
  });

  it("confirmar entrega atualiza entregaLocalLiberada em memória e no DataVault", async () => {
    await montar({
      ...linhaBase(),
      entrega_confirmada_em: null,
      pagamento_confirmado_em: null,
    });
    expect(visto.config?.entregaLocalLiberada).toBe(false);
    expect(visto.config?.pagamentoNaEntregaLiberado).toBe(false);

    rpcResultado.data = {
      ...linhaBase(),
      entrega_confirmada_em: "2026-12-10T20:00:00+00:00",
      pagamento_confirmado_em: null,
    };
    expect(await gravar({ entregaConfirmada: true })).toBe(true);

    expect(visto.config?.entregaConfirmada).toBe(true);
    expect(visto.config?.entregaLocalLiberada).toBe(true);
    expect(visto.config?.pagamentoNaEntregaLiberado).toBe(false);

    const gravadoNoCofre = cofrePut.mock.calls.at(-1)?.[1] as
      | Record<string, unknown>
      | undefined;
    expect(gravadoNoCofre?.entregaLocalLiberada).toBe(true);
    expect(gravadoNoCofre?.pagamentoNaEntregaLiberado).toBe(false);
  });

  it("confirmar pagamento atualiza pagamentoNaEntregaLiberado em memória e no DataVault", async () => {
    await montar({
      ...linhaBase(),
      entrega_confirmada_em: null,
      pagamento_confirmado_em: null,
    });
    expect(visto.config?.pagamentoNaEntregaLiberado).toBe(false);

    rpcResultado.data = {
      ...linhaBase(),
      formas_pagamento_entrega: ["pix"],
      entrega_confirmada_em: null,
      pagamento_confirmado_em: "2026-12-10T20:05:00+00:00",
    };
    expect(
      await gravar({
        formasPagamentoEntrega: ["pix"],
        pagamentoConfirmado: true,
      }),
    ).toBe(true);

    expect(visto.config?.pagamentoConfirmado).toBe(true);
    expect(visto.config?.pagamentoNaEntregaLiberado).toBe(true);
    expect(visto.config?.entregaLocalLiberada).toBe(false);

    const gravadoNoCofre = cofrePut.mock.calls.at(-1)?.[1] as
      | Record<string, unknown>
      | undefined;
    expect(gravadoNoCofre?.pagamentoNaEntregaLiberado).toBe(true);
    expect(gravadoNoCofre?.entregaLocalLiberada).toBe(false);
  });

  it("linha devolvida sem colunas de confirmação não inventa liberações", async () => {
    await montar(linhaBase());
    expect(visto.config && "entregaLocalLiberada" in visto.config).toBe(false);
    expect(visto.config && "pagamentoNaEntregaLiberado" in visto.config).toBe(
      false,
    );

    rpcResultado.data = { ...linhaBase(), shipping_fee: 20 };
    expect(await gravar({ shippingFee: 20 })).toBe(true);

    expect(visto.config && "entregaLocalLiberada" in visto.config).toBe(false);
    expect(visto.config && "pagamentoNaEntregaLiberado" in visto.config).toBe(
      false,
    );
  });
});
