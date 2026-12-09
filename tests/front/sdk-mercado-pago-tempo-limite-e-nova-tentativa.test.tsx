// @vitest-environment jsdom
//
// T40-04 (ALTO): quando `<script data-mp-sdk="1">` pendura sem disparar
// `error` (ex.: 3G / iOS PWA), o prazo de 15 s de `PagamentoComCartao` mostra
// "Tentar de novo", mas sem descartar `promessaSdk` toda tentativa seguinte
// herdava a MESMA promessa travada para sempre.
//
// Este arquivo prova o contrato completo:
// 1. Timeout no `<PagamentoComCartao />` -> "Tentar de novo" remove a tag
//    travada, injeta uma `<script data-mp-sdk="1">` nova e monta o Brick ao
//    receber `load`.
// 2. Se a 1a `<script>` dispara `load` 1 s DEPOIS do timeout (antes do clique
//    em "Tentar de novo"), o clique resolve na hora SEM criar 2a `<script>`.
// 3. Chamadas sem prazo (`void carregarSdkMercadoPago()`) continuam sem timer,
//    sem `UnhandledPromiseRejection`, preservando `p1 === p2` e adoção de tag.
// 4. Bordas: `error` tardio após timeout, `error` na tag removida não derruba
//    a 2a tentativa, dois timeouts seguidos, chamadas concorrentes (StrictMode),
//    prazo inválido/omitido e tag pré-existente adotada que pendura.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: vi.fn(),
    functions: { invoke: vi.fn() },
  },
}));

const { criarPagamento } = vi.hoisted(() => ({ criarPagamento: vi.fn() }));
vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ criarPagamento }),
}));

// @ts-expect-error flag interna do React, sem tipo público
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const CONFIG_CARTAO = { credito: true, debito: false, parcelasMax: 6 };
const CHAVE_MP_TESTE = "TEST-00000000-0000-0000-0000-000000000000";

async function importarSdkLimpo() {
  vi.resetModules();
  return await import("@/components/checkout/sdk-mercado-pago");
}

async function importarTelaCartaoLimpa() {
  vi.resetModules();
  const sdk = await import("@/components/checkout/sdk-mercado-pago");
  const cartao = await import("@/components/checkout/PagamentoComCartao");
  return { sdk, cartao };
}

function tagsSdk(): HTMLScriptElement[] {
  return Array.from(
    document.querySelectorAll<HTMLScriptElement>("script[data-mp-sdk]"),
  );
}

function instalarBrickFalso() {
  const create = vi.fn(
    async (
      _brick: string,
      _container: string,
      opcoes: { callbacks?: { onReady?: () => void } },
    ) => {
      opcoes.callbacks?.onReady?.();
      return { unmount: vi.fn() };
    },
  );
  // @ts-expect-error stub do SDK
  globalThis.MercadoPago = vi.fn(function MercadoPagoStub() {
    return { bricks: () => ({ create }) };
  });
  return { create };
}

function botaoPorTexto(
  raiz: ParentNode,
  texto: string,
): HTMLButtonElement | undefined {
  return Array.from(raiz.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === texto,
  );
}

beforeEach(() => {
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  vi.stubEnv("VITE_MP_PUBLIC_KEY", CHAVE_MP_TESTE);
});

afterEach(() => {
  vi.useRealTimers();
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  // @ts-expect-error limpando o global entre testes
  globalThis.MercadoPago = undefined;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("PagamentoComCartao — 'Tentar de novo' após timeout do SDK", () => {
  let hospedeiro: HTMLDivElement | null = null;
  let raiz: Root | null = null;

  afterEach(async () => {
    const paraDesmontar = raiz;
    raiz = null;
    if (paraDesmontar) {
      await act(async () => {
        paraDesmontar.unmount();
      });
    }
    hospedeiro?.remove();
    hospedeiro = null;
  });

  it("script pendurado por 15s sem error: 'Tentar de novo' remove a tag travada, injeta nova script e monta o Brick no load", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { cartao } = await importarTelaCartaoLimpa();
    const { create } = instalarBrickFalso();

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);

    await act(async () => {
      raiz!.render(
        <cartao.PagamentoComCartao
          orderId="ped-timeout-1"
          valor={120}
          config={CONFIG_CARTAO}
          onErro={vi.fn()}
          onPagarComPix={vi.fn()}
        />,
      );
    });

    const tagsIniciais = tagsSdk();
    expect(tagsIniciais).toHaveLength(1);
    const tagTravada = tagsIniciais[0] as HTMLScriptElement;

    // 15s sem `load` nem `error`: cai na falha de montagem com "Tentar de novo".
    await act(async () => {
      await vi.advanceTimersByTimeAsync(
        cartao.TEMPO_LIMITE_CARREGAMENTO_SDK_MS + 100,
      );
    });

    const botaoTentar = botaoPorTexto(hospedeiro, "Tentar de novo");
    expect(botaoTentar).toBeDefined();
    expect(create).not.toHaveBeenCalled();

    // Usuário toca em "Tentar de novo": remove a tag travada e injeta uma nova.
    await act(async () => {
      botaoTentar!.click();
    });

    expect(tagTravada.isConnected).toBe(false);
    const tagsAposRetry = tagsSdk();
    expect(tagsAposRetry).toHaveLength(1);
    const tagNova = tagsAposRetry[0] as HTMLScriptElement;
    expect(tagNova).not.toBe(tagTravada);
    expect(tagNova.src).toBe("https://sdk.mercadopago.com/js/v2");
    expect(tagNova.dataset.mpSdk).toBe("1");

    // A nova tag carrega: o Brick monta normalmente e o aviso de erro some.
    await act(async () => {
      tagNova.dispatchEvent(new Event("load"));
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(create).toHaveBeenCalledTimes(1);
    expect(botaoPorTexto(hospedeiro, "Tentar de novo")).toBeUndefined();
    expect(hospedeiro.textContent).not.toContain(
      "Carregando o formulário do cartão",
    );
  });

  it("se a 1a script dispara load 1s DEPOIS do timeout (antes do clique), 'Tentar de novo' resolve na hora SEM criar 2a script", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { cartao } = await importarTelaCartaoLimpa();
    const { create } = instalarBrickFalso();

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);

    await act(async () => {
      raiz!.render(
        <cartao.PagamentoComCartao
          orderId="ped-timeout-load-tardio"
          valor={120}
          config={CONFIG_CARTAO}
          onErro={vi.fn()}
          onPagarComPix={vi.fn()}
        />,
      );
    });

    const tagOriginal = tagsSdk()[0] as HTMLScriptElement;
    expect(tagOriginal).toBeDefined();

    // Estoura os 15s -> exibe "Tentar de novo".
    await act(async () => {
      await vi.advanceTimersByTimeAsync(
        cartao.TEMPO_LIMITE_CARREGAMENTO_SDK_MS + 100,
      );
    });
    expect(botaoPorTexto(hospedeiro, "Tentar de novo")).toBeDefined();
    expect(create).not.toHaveBeenCalled();

    // 1s depois do timeout (ainda antes do clique), a 1a tag finalmente carrega.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
      tagOriginal.dispatchEvent(new Event("load"));
      await vi.advanceTimersByTimeAsync(0);
    });

    // Agora o usuário clica em "Tentar de novo": deve reutilizar a 1a tag já
    // carregada sem injetar 2a `<script>` e montar o Brick imediatamente.
    const botaoTentar = botaoPorTexto(hospedeiro, "Tentar de novo");
    expect(botaoTentar).toBeDefined();
    await act(async () => {
      botaoTentar!.click();
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(tagsSdk()).toEqual([tagOriginal]);
    expect(tagOriginal.isConnected).toBe(true);
    expect(create).toHaveBeenCalledTimes(1);
    expect(botaoPorTexto(hospedeiro, "Tentar de novo")).toBeUndefined();
  });
});

describe("carregarSdkMercadoPago — prazo opt-in, bordas e compatibilidade sem prazo", () => {
  // O `load` só vale como "SDK chegou" quando `MercadoPago` já é construtor
  // (load vazio de portal cativo é falha): estes testes simulam o SDK de verdade.
  beforeEach(() => {
    // @ts-expect-error stub do SDK
    globalThis.MercadoPago = vi.fn(function MercadoPagoStub() {});
  });

  it("chamadas sem prazo continuam sem timer (sem UnhandledPromiseRejection) e preservam p1 === p2", async () => {
    vi.useFakeTimers();
    const { carregarSdkMercadoPago } = await importarSdkLimpo();

    const p1 = carregarSdkMercadoPago();
    const p2 = carregarSdkMercadoPago();
    expect(p1).toBe(p2);
    expect(tagsSdk()).toHaveLength(1);

    // Avança muito além de 15s sem disparar load nem error: nenhuma rejeição.
    await vi.advanceTimersByTimeAsync(120_000);
    expect(tagsSdk()).toHaveLength(1);

    // Também vale com objeto vazio ou prazos inválidos (0, negativo, NaN, Infinity).
    expect(carregarSdkMercadoPago({})).toBe(p1);
    expect(carregarSdkMercadoPago({ prazoMs: 0 })).toBe(p1);
    expect(carregarSdkMercadoPago({ prazoMs: -50 })).toBe(p1);
    expect(carregarSdkMercadoPago({ prazoMs: Number.NaN })).toBe(p1);
    expect(carregarSdkMercadoPago({ prazoMs: Number.POSITIVE_INFINITY })).toBe(
      p1,
    );

    tagsSdk()[0]!.dispatchEvent(new Event("load"));
    await expect(p1).resolves.toBeUndefined();
  });

  it("prazo vencido libera nova tentativa e ignora error tardio da tag antiga (sem UnhandledPromiseRejection)", async () => {
    vi.useFakeTimers();
    const { carregarSdkMercadoPago } = await importarSdkLimpo();

    let erro1: unknown = null;
    void carregarSdkMercadoPago({ prazoMs: 15_000 }).catch((erro) => {
      erro1 = erro;
    });
    const tag1 = tagsSdk()[0] as HTMLScriptElement;

    await vi.advanceTimersByTimeAsync(15_000);
    expect(erro1).toBeInstanceOf(Error);
    expect((erro1 as { tempoLimite?: unknown }).tempoLimite).toBe(true);

    // 1s depois, a tag antiga dispara `error` antes do retry: remove a tag e
    // não gera rejeição não tratada.
    await vi.advanceTimersByTimeAsync(1_000);
    tag1.dispatchEvent(new Event("error"));
    await vi.advanceTimersByTimeAsync(0);
    expect(tag1.isConnected).toBe(false);
    expect(tagsSdk()).toHaveLength(0);

    // Retry injeta nova tag e resolve no load.
    const p2 = carregarSdkMercadoPago({ prazoMs: 15_000 });
    const tag2 = tagsSdk()[0] as HTMLScriptElement;
    expect(tag2).toBeDefined();
    expect(tag2).not.toBe(tag1);

    tag2.dispatchEvent(new Event("load"));
    await expect(p2).resolves.toBeUndefined();
  });

  it("error na tag antiga já removida pelo retry NÃO corrompe nem derruba a nova tentativa em voo", async () => {
    vi.useFakeTimers();
    const { carregarSdkMercadoPago } = await importarSdkLimpo();

    let erro1: unknown = null;
    void carregarSdkMercadoPago({ prazoMs: 15_000 }).catch((erro) => {
      erro1 = erro;
    });
    const tag1 = tagsSdk()[0] as HTMLScriptElement;

    await vi.advanceTimersByTimeAsync(15_000);
    expect(erro1).toBeInstanceOf(Error);

    // Retry imediato: remove tag1 e injeta tag2.
    const p2 = carregarSdkMercadoPago({ prazoMs: 15_000 });
    expect(tag1.isConnected).toBe(false);
    const tag2 = tagsSdk()[0] as HTMLScriptElement;
    expect(tag2).not.toBe(tag1);

    // A tag1 (já desconectada) dispara `error` enquanto tag2 está carregando.
    tag1.dispatchEvent(new Event("error"));
    await vi.advanceTimersByTimeAsync(0);

    // A chamada concorrente seguinte continua reutilizando tag2 (não cria tag3).
    const p2b = carregarSdkMercadoPago();
    expect(tagsSdk()).toEqual([tag2]);

    tag2.dispatchEvent(new Event("load"));
    await expect(p2).resolves.toBeUndefined();
    await expect(p2b).resolves.toBeUndefined();
  });

  it("dois timeouts consecutivos: 3a tentativa limpa a 2a tag travada e conclui com apenas 1 script no DOM", async () => {
    vi.useFakeTimers();
    const { carregarSdkMercadoPago } = await importarSdkLimpo();

    let erro1: unknown = null;
    void carregarSdkMercadoPago({ prazoMs: 15_000 }).catch((e) => {
      erro1 = e;
    });
    const tag1 = tagsSdk()[0] as HTMLScriptElement;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(erro1).toBeInstanceOf(Error);

    let erro2: unknown = null;
    void carregarSdkMercadoPago({ prazoMs: 15_000 }).catch((e) => {
      erro2 = e;
    });
    const tag2 = tagsSdk()[0] as HTMLScriptElement;
    expect(tag1.isConnected).toBe(false);
    expect(tag2).not.toBe(tag1);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(erro2).toBeInstanceOf(Error);

    const p3 = carregarSdkMercadoPago({ prazoMs: 15_000 });
    const tag3 = tagsSdk()[0] as HTMLScriptElement;
    expect(tag2.isConnected).toBe(false);
    expect(tag3).not.toBe(tag2);
    expect(tagsSdk()).toEqual([tag3]);

    tag3.dispatchEvent(new Event("load"));
    await expect(p3).resolves.toBeUndefined();
  });

  it("chamadas concorrentes com prazo (ex.: StrictMode) compartilham uma única tag e ambas liberam retry no timeout", async () => {
    vi.useFakeTimers();
    const { carregarSdkMercadoPago } = await importarSdkLimpo();

    let erro1: unknown = null;
    let erro2: unknown = null;
    void carregarSdkMercadoPago({ prazoMs: 15_000 }).catch((e) => {
      erro1 = e;
    });
    void carregarSdkMercadoPago({ prazoMs: 15_000 }).catch((e) => {
      erro2 = e;
    });
    expect(tagsSdk()).toHaveLength(1);
    const tag1 = tagsSdk()[0] as HTMLScriptElement;

    await vi.advanceTimersByTimeAsync(15_000);
    expect(erro1).toBeInstanceOf(Error);
    expect(erro2).toBeInstanceOf(Error);

    const p3 = carregarSdkMercadoPago({ prazoMs: 15_000 });
    expect(tag1.isConnected).toBe(false);
    const tag2 = tagsSdk()[0] as HTMLScriptElement;
    expect(tag2).not.toBe(tag1);

    tag2.dispatchEvent(new Event("load"));
    await expect(p3).resolves.toBeUndefined();
  });

  it("tag pré-existente adotada no body que pendura: fica no body até vencer e é substituída por tag nova no head no retry", async () => {
    vi.useFakeTimers();
    const adotada = document.createElement("script");
    adotada.dataset.mpSdk = "1";
    document.body.appendChild(adotada);

    const { carregarSdkMercadoPago } = await importarSdkLimpo();
    let erro1: unknown = null;
    void carregarSdkMercadoPago({ prazoMs: 15_000 }).catch((e) => {
      erro1 = e;
    });

    // Enquanto carrega, não move a tag adotada.
    expect(adotada.parentElement).toBe(document.body);
    expect(tagsSdk()).toEqual([adotada]);

    await vi.advanceTimersByTimeAsync(15_000);
    expect(erro1).toBeInstanceOf(Error);

    // No retry, remove a adotada travada e injeta uma nova no head.
    const p2 = carregarSdkMercadoPago({ prazoMs: 15_000 });
    expect(adotada.isConnected).toBe(false);
    const nova = tagsSdk()[0] as HTMLScriptElement;
    expect(nova).not.toBe(adotada);
    expect(nova.parentElement).toBe(document.head);
    expect(nova.src).toBe("https://sdk.mercadopago.com/js/v2");

    nova.dispatchEvent(new Event("load"));
    await expect(p2).resolves.toBeUndefined();
  });
});
