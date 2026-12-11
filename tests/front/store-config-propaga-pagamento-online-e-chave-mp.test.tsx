// @vitest-environment jsdom
//
// Ficha velha do HTML (cache-first do service worker) × leitura viva da
// `v_store_config` no StoreContext:
//   - a ficha continua como valor inicial e reserva quando a leitura do banco
//     falha (nunca liga pagamento sem confirmação booleana real do banco);
//   - quando o StoreContext lê `pagamento_online` e `mp_public_key` do banco
//     (ou recebe evento Realtime), propaga para `config`, `configuracaoDaLoja`,
//     `usePagamentoPeloAppNaSessao`, `AvisoLojaSePreparando` e
//     `useConfigDoCartao`;
//   - o cofre offline (DataVault) nunca grava nem restaura `pagamentoOnline`
//     ou `mpPublicKey` para não ligar cobrança com cache velho sem rede;
//   - a recusa do servidor na sessão (`marcarPagamentoPeloAppRecusado`) segue
//     valendo mesmo se uma resposta atrasada do banco trouxer `true`.
import { act, useEffect, useRef } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AvisoLojaSePreparando } from "@/components/ui/custom/AvisoLojaSePreparando";
import {
  chavePublicaMercadoPago,
  esquecerPagamentoDaLojaDoBanco,
  pagamentoOnlineLigado,
} from "@/config/configuracaoDaLoja";
import type { FichaDaLoja } from "@/config/fichaDaLojaContract";
import { StoreProvider, useStore } from "@/contexts/StoreContext";
import {
  type EstadoDaConfigDoCartao,
  useConfigDoCartao,
} from "@/hooks/useConfigDoCartao";
import { FRASE_LOJA_SE_PREPARANDO_PARA_PEDIDOS } from "@/lib/loja-se-preparando";
import {
  esquecerRecusaDoPagamentoPeloApp,
  marcarPagamentoPeloAppRecusado,
  pagamentoPeloAppNaSessao,
  usePagamentoPeloAppNaSessao,
} from "@/lib/pagamento-pelo-app-na-sessao";
import { parseStoreIdentity } from "@/lib/storeIdentity";
import type { CartItem, StoreConfig } from "@/types";

const SUPABASE_URL = "https://abcdefghijklmnopqrst.supabase.co";
const HASH = "a".repeat(64);

function asset(
  name: string,
  mediaType: string,
  width?: number,
  height?: number,
) {
  return {
    path: `v1/${HASH}/${name}`,
    sha256: HASH,
    media_type: mediaType,
    bytes: 100,
    ...(width === undefined ? {} : { width, height }),
  };
}

function identidadeValida() {
  const header = asset("header.png", "image/png");
  return parseStoreIdentity(
    {
      store_name: "Loja Ficha Velha",
      store_city: null,
      store_state: null,
      primary_color: "#123456",
      secondary_color: "#abcdef",
      accent_color: "#fedcba",
      logo_url: `${SUPABASE_URL}/storage/v1/object/public/branding/${header.path}`,
      branding_assets: {
        version: 1,
        originals: [header],
        header,
        loader: header,
        favicon: asset("favicon.png", "image/png"),
        apple_touch: asset("apple.png", "image/png", 180, 180),
        icon_192: asset("icon192.png", "image/png", 192, 192),
        icon_512: asset("icon512.png", "image/png", 512, 512),
        maskable_512: asset("maskable.png", "image/png", 512, 512),
        og: asset("og.png", "image/png", 1200, 630),
      },
    },
    SUPABASE_URL,
  );
}

function fichaValida(
  overrides: Partial<FichaDaLoja["configuracao"]> = {},
): FichaDaLoja {
  return {
    schemaVersion: 2,
    host: "loja-cache.exemplo.com",
    identidade: {
      identity: identidadeValida(),
      localUrls: {
        originals: ["https://cdn.exemplo/originals/o.png"],
        header: "https://cdn.exemplo/header.png",
        loader: "https://cdn.exemplo/loader.png",
        favicon: "https://cdn.exemplo/favicon.png",
        apple_touch: "https://cdn.exemplo/apple.png",
        icon_192: "https://cdn.exemplo/icon192.png",
        icon_512: "https://cdn.exemplo/icon512.png",
        maskable_512: "https://cdn.exemplo/maskable.png",
        og: "https://cdn.exemplo/og.png",
      },
      publicUrl: "https://loja-cache.exemplo.com",
      identityRevision: "d".repeat(64),
    },
    conexao: {
      supabaseUrl: SUPABASE_URL,
      publishableKey: "sb_publishable_store_config_teste",
    },
    configuracao: {
      mpPublicKey: null,
      vapidPublicKey: null,
      pagamentoOnline: false,
      manutencao: false,
      ...overrides,
    },
  };
}

type RespostaBanco = { data: unknown; error: unknown };

const { h, cofrePut, lerConfigDoCartao } = vi.hoisted(() => ({
  h: {
    ficha: null as FichaDaLoja | null,
    cofreConfig: null as Record<string, unknown> | null,
    tabelasConsultadas: [] as string[],
    respostaConfig: (): Promise<RespostaBanco> =>
      Promise.resolve({ data: null, error: { message: "sem resposta" } }),
    callbacksDeSync: [] as Array<(event: unknown) => void>,
  },
  cofrePut: vi.fn().mockResolvedValue(undefined),
  lerConfigDoCartao: vi.fn(),
}));

vi.mock("@/config/fichaDaLoja", () => ({
  lerFichaDaLoja: () => h.ficha,
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isAdmin: false, loading: false, user: null }),
}));

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));

vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => false,
}));

vi.mock("@/lib/dataVault", () => ({
  DataVault: {
    init: vi.fn().mockResolvedValue({
      getById: vi.fn((store: string) =>
        Promise.resolve(store === "store_config" ? h.cofreConfig : null),
      ),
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
    onSync: vi.fn((cb: (event: unknown) => void) => {
      h.callbacksDeSync.push(cb);
      return () => {};
    }),
  },
}));

vi.mock("@/lib/config-do-cartao", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/config-do-cartao")>();
  return {
    ...real,
    lerConfigDoCartao: () => lerConfigDoCartao(),
  };
});

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), loading: vi.fn() },
}));

function consultaEncadeada(
  promessa: Promise<RespostaBanco>,
): Record<string, unknown> {
  const alvo: unknown = () => consultaEncadeada(promessa);
  return new Proxy(alvo as Record<string, unknown>, {
    get(_t, prop) {
      if (prop === "then") {
        return (resolve: (v: unknown) => void, reject?: (e: unknown) => void) =>
          promessa.then(resolve, reject);
      }
      return () => consultaEncadeada(promessa);
    },
    apply() {
      return consultaEncadeada(promessa);
    },
  });
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => {
      h.tabelasConsultadas.push(tabela);
      if (tabela === "v_store_config" || tabela === "store_config") {
        return consultaEncadeada(h.respostaConfig());
      }
      return consultaEncadeada(Promise.resolve({ data: [], error: null }));
    },
    rpc: () => consultaEncadeada(Promise.resolve({ data: null, error: null })),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const itemDoCarrinho: CartItem = {
  product: {
    id: "prod-1",
    name: "Camisa Teste",
    description: "",
    price: 90,
    images: [],
    category: "geral",
    stock: 5,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: new Date(0).toISOString(),
  },
  quantity: 1,
};

function linhaBase(
  extras: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: 1,
    free_shipping_min: 0,
    shipping_fee: 15,
    whatsapp_number: "34999999999",
    share_text: "Olha essa loja!",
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
    store_address: "Rua Teste, 100",
    entrega_local_liberada: true,
    pagamento_na_entrega_liberado: false,
    ...extras,
  };
}

const visto: {
  config: StoreConfig | null;
  onlineLigado: boolean;
  estadoDoCartao: EstadoDaConfigDoCartao | null;
} = {
  config: null,
  onlineLigado: false,
  estadoDoCartao: null,
};

function ConsumidorDaVitrine() {
  const { config } = useStore();
  const onlineLigado = usePagamentoPeloAppNaSessao(config.pagamentoOnline);
  const estadoDoCartao = useConfigDoCartao(onlineLigado);
  const ref = useRef(visto);
  useEffect(() => {
    ref.current.config = config;
    ref.current.onlineLigado = onlineLigado;
    ref.current.estadoDoCartao = estadoDoCartao;
  });
  return <AvisoLojaSePreparando cart={[itemDoCarrinho]} />;
}

async function drenar() {
  await act(async () => {
    for (let i = 0; i < 25; i++) await Promise.resolve();
  });
}

describe("StoreContext — propaga pagamento_online e mp_public_key vivos da v_store_config", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    esquecerPagamentoDaLojaDoBanco();
    esquecerRecusaDoPagamentoPeloApp();
    h.ficha = fichaValida({ pagamentoOnline: false, mpPublicKey: null });
    h.cofreConfig = null;
    h.tabelasConsultadas = [];
    h.callbacksDeSync = [];
    visto.config = null;
    visto.onlineLigado = false;
    visto.estadoDoCartao = null;
    lerConfigDoCartao.mockResolvedValue({
      ok: true,
      config: { credito: true, debito: false, parcelasMax: 3 },
    });
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    esquecerPagamentoDaLojaDoBanco();
    esquecerRecusaDoPagamentoPeloApp();
    vi.restoreAllMocks();
  });

  async function montar() {
    await act(async () => {
      raiz.render(
        <StoreProvider>
          <ConsumidorDaVitrine />
        </StoreProvider>,
      );
    });
    await drenar();
  }

  it("ficha velha (false/null) destrava quando v_store_config traz pagamento_online true e mp_public_key, sem gravar no cofre", async () => {
    let resolverBanco!: (v: RespostaBanco) => void;
    h.respostaConfig = () =>
      new Promise<RespostaBanco>((resolve) => {
        resolverBanco = resolve;
      });
    // Loja já tinha config no cofre com pagamento na entrega bloqueado — o
    // aviso "se preparando" aparece enquanto a ficha velha diz false.
    h.cofreConfig = {
      id: "singleton",
      shippingCoverage: "local",
      entregaLocalLiberada: true,
      pagamentoNaEntregaLiberado: false,
    };

    await montar();

    expect(h.tabelasConsultadas).toContain("v_store_config");
    expect(visto.onlineLigado).toBe(false);
    expect(pagamentoOnlineLigado()).toBe(false);
    expect(chavePublicaMercadoPago()).toBeNull();
    expect(hospedeiro.textContent).toContain(
      FRASE_LOJA_SE_PREPARANDO_PARA_PEDIDOS,
    );
    expect(visto.estadoDoCartao).toEqual({ estado: "pronto", config: null });
    expect(lerConfigDoCartao).not.toHaveBeenCalled();

    await act(async () => {
      resolverBanco({
        data: linhaBase({
          pagamento_online: true,
          mp_public_key: "APP_USR-banco-novo",
        }),
        error: null,
      });
    });
    await drenar();

    expect(visto.config?.pagamentoOnline).toBe(true);
    expect(visto.config?.mpPublicKey).toBe("APP_USR-banco-novo");
    expect(visto.onlineLigado).toBe(true);
    expect(pagamentoOnlineLigado()).toBe(true);
    expect(chavePublicaMercadoPago()).toBe("APP_USR-banco-novo");
    expect(hospedeiro.textContent).not.toContain(
      FRASE_LOJA_SE_PREPARANDO_PARA_PEDIDOS,
    );
    expect(lerConfigDoCartao).toHaveBeenCalledTimes(1);
    expect(visto.estadoDoCartao).toEqual({
      estado: "pronto",
      config: { credito: true, debito: false, parcelasMax: 3 },
    });

    // O cofre offline nunca recebe pagamentoOnline nem mpPublicKey.
    expect(cofrePut).toHaveBeenCalled();
    for (const chamada of cofrePut.mock.calls) {
      if (chamada[0] === "store_config") {
        const gravado = chamada[1] as Record<string, unknown>;
        expect("pagamentoOnline" in gravado).toBe(false);
        expect("mpPublicKey" in gravado).toBe(false);
      }
    }
  });

  it("ficha velha (true/chave antiga) desliga quando v_store_config devolve pagamento_online false e mp_public_key null", async () => {
    h.ficha = fichaValida({
      pagamentoOnline: true,
      mpPublicKey: "APP_USR-ficha-velha",
    });
    h.respostaConfig = () =>
      Promise.resolve({
        data: linhaBase({
          pagamento_online: false,
          mp_public_key: null,
        }),
        error: null,
      });

    await montar();

    expect(visto.config?.pagamentoOnline).toBe(false);
    expect(visto.config?.mpPublicKey).toBeNull();
    expect(visto.onlineLigado).toBe(false);
    expect(pagamentoOnlineLigado()).toBe(false);
    expect(chavePublicaMercadoPago()).toBeNull();
    expect(visto.estadoDoCartao).toEqual({ estado: "pronto", config: null });
  });

  it("quando a leitura do banco falha, mantém a ficha do HTML (e nunca liga com cache velho do cofre)", async () => {
    h.ficha = fichaValida({ pagamentoOnline: false, mpPublicKey: null });
    h.cofreConfig = {
      id: "singleton",
      pagamentoOnline: true,
      mpPublicKey: "APP_USR-cache-velho",
      pagamentoNaEntregaLiberado: false,
      entregaLocalLiberada: true,
    };
    h.respostaConfig = () =>
      Promise.resolve({
        data: null,
        error: { message: "falha de rede" },
      });

    await montar();

    expect(visto.config && "pagamentoOnline" in visto.config).toBe(false);
    expect(visto.config && "mpPublicKey" in visto.config).toBe(false);
    expect(visto.onlineLigado).toBe(false);
    expect(pagamentoOnlineLigado()).toBe(false);
    expect(chavePublicaMercadoPago()).toBeNull();
    expect(lerConfigDoCartao).not.toHaveBeenCalled();
  });

  it("quando a leitura do banco falha e a ficha do HTML traz pagamento ligado, a ficha segue como reserva", async () => {
    h.ficha = fichaValida({
      pagamentoOnline: true,
      mpPublicKey: "APP_USR-ficha-velha",
    });
    h.respostaConfig = () =>
      Promise.resolve({
        data: null,
        error: { message: "falha de rede" },
      });

    await montar();

    expect(visto.config && "pagamentoOnline" in visto.config).toBe(false);
    expect(visto.onlineLigado).toBe(true);
    expect(pagamentoOnlineLigado()).toBe(true);
    expect(chavePublicaMercadoPago()).toBe("APP_USR-ficha-velha");
    expect(lerConfigDoCartao).toHaveBeenCalledTimes(1);
  });

  it("falha fechada: pagamento_online de tipo errado ('true') nunca liga e mp_public_key só com espaços vira null", async () => {
    h.ficha = fichaValida({
      pagamentoOnline: false,
      mpPublicKey: "APP_USR-ficha-velha",
    });
    h.respostaConfig = () =>
      Promise.resolve({
        data: linhaBase({
          pagamento_online: "true",
          mp_public_key: "   ",
        }),
        error: null,
      });

    await montar();

    expect(visto.config && "pagamentoOnline" in visto.config).toBe(false);
    expect(visto.config?.mpPublicKey).toBeNull();
    expect(visto.onlineLigado).toBe(false);
    expect(pagamentoOnlineLigado()).toBe(false);
    expect(chavePublicaMercadoPago()).toBeNull();
  });

  it("recusa do servidor na sessão vence mesmo se o banco responder true depois", async () => {
    let resolverBanco!: (v: RespostaBanco) => void;
    h.respostaConfig = () =>
      new Promise<RespostaBanco>((resolve) => {
        resolverBanco = resolve;
      });
    await montar();

    act(() => {
      marcarPagamentoPeloAppRecusado();
    });

    await act(async () => {
      resolverBanco({
        data: linhaBase({
          pagamento_online: true,
          mp_public_key: "APP_USR-banco-novo",
        }),
        error: null,
      });
    });
    await drenar();

    expect(visto.onlineLigado).toBe(false);
    expect(pagamentoPeloAppNaSessao(visto.config?.pagamentoOnline)).toBe(false);
    expect(lerConfigDoCartao).not.toHaveBeenCalled();
  });

  it("evento Realtime de store_config atualiza pagamentoOnline e mpPublicKey ao vivo", async () => {
    h.respostaConfig = () =>
      Promise.resolve({
        data: linhaBase({
          pagamento_online: false,
          mp_public_key: null,
        }),
        error: null,
      });
    await montar();
    expect(visto.onlineLigado).toBe(false);
    expect(lerConfigDoCartao).not.toHaveBeenCalled();

    await act(async () => {
      for (const cb of h.callbacksDeSync) {
        cb({
          store: "store_config",
          eventType: "UPDATE",
          newRecord: linhaBase({
            pagamento_online: true,
            mp_public_key: "APP_USR-realtime",
          }),
        });
      }
    });
    await drenar();

    expect(visto.config?.pagamentoOnline).toBe(true);
    expect(visto.config?.mpPublicKey).toBe("APP_USR-realtime");
    expect(visto.onlineLigado).toBe(true);
    expect(chavePublicaMercadoPago()).toBe("APP_USR-realtime");
    expect(lerConfigDoCartao).toHaveBeenCalledTimes(1);
    expect(visto.estadoDoCartao).toEqual({
      estado: "pronto",
      config: { credito: true, debito: false, parcelasMax: 3 },
    });
  });
});
