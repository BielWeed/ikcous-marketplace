// @vitest-environment jsdom
//
// O carregador do SDK do Mercado Pago (`src/components/checkout/sdk-mercado-pago.ts`):
// a tag que ele anexa (endereço, assíncrona, marcada), a promessa que é UMA só
// por sessão (StrictMode monta duas vezes), a tag que já está na página, e a
// falha que limpa tudo para a próxima tentativa recomeçar. Os testes de tela
// trocam o carregador por um dublê; aqui ele roda de verdade.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Modulo = typeof import("@/components/checkout/sdk-mercado-pago");

// A promessa fica guardada em módulo: cada teste importa uma cópia nova.
async function modulo(): Promise<Modulo> {
  vi.resetModules();
  return await import("@/components/checkout/sdk-mercado-pago");
}

function tags(): HTMLScriptElement[] {
  return Array.from(
    document.querySelectorAll<HTMLScriptElement>("script[data-mp-sdk]"),
  );
}

// O SDK de verdade, ao rodar, deixa `MercadoPago` global antes do `load`.
function definirMercadoPago(valor: unknown): void {
  (globalThis as { MercadoPago?: unknown }).MercadoPago = valor;
}

beforeEach(() => {
  for (const tag of tags()) tag.remove();
  definirMercadoPago(undefined);
});

afterEach(() => {
  for (const tag of tags()) tag.remove();
  definirMercadoPago(undefined);
});

describe("carregarSdkMercadoPago — a tag", () => {
  it("anexa UM script assíncrono, do endereço do SDK v2, marcado como do SDK, no head", () => {
    return modulo().then(({ carregarSdkMercadoPago }) => {
      void carregarSdkMercadoPago();
      const achadas = tags();
      expect(achadas).toHaveLength(1);
      const tag = achadas[0] as HTMLScriptElement;
      expect(tag.src).toBe("https://sdk.mercadopago.com/js/v2");
      expect(tag.async).toBe(true);
      expect(tag.dataset.mpSdk).toBe("1");
      expect(tag.parentElement).toBe(document.head);
    });
  });

  it("chamar de novo antes de terminar devolve a MESMA promessa e não duplica a tag", async () => {
    const { carregarSdkMercadoPago } = await modulo();
    const a = carregarSdkMercadoPago();
    const b = carregarSdkMercadoPago();
    expect(b).toBe(a);
    expect(tags()).toHaveLength(1);
  });

  it("resolve quando o script carrega e continua resolvida nas chamadas seguintes", async () => {
    const { carregarSdkMercadoPago } = await modulo();
    const promessa = carregarSdkMercadoPago();
    definirMercadoPago(function MercadoPago() {});
    (tags()[0] as HTMLScriptElement).dispatchEvent(new Event("load"));
    await expect(promessa).resolves.toBeUndefined();
    await expect(carregarSdkMercadoPago()).resolves.toBeUndefined();
    expect(tags()).toHaveLength(1);
  });
});

describe("carregarSdkMercadoPago — tag que já está na página", () => {
  it("adota a tag existente: não cria outra e resolve quando ELA carrega", async () => {
    const existente = document.createElement("script");
    existente.dataset.mpSdk = "1";
    document.head.appendChild(existente);
    const { carregarSdkMercadoPago } = await modulo();
    const promessa = carregarSdkMercadoPago();
    expect(tags()).toEqual([existente]);
    // adotar não mexe no endereço da tag que já estava lá
    expect(existente.getAttribute("src")).toBeNull();
    definirMercadoPago(function MercadoPago() {});
    existente.dispatchEvent(new Event("load"));
    await expect(promessa).resolves.toBeUndefined();
  });
});

describe("carregarSdkMercadoPago — falha e nova tentativa", () => {
  it("script que falha rejeita com a frase da cliente, REMOVE a tag morta e libera nova tentativa", async () => {
    const { carregarSdkMercadoPago } = await modulo();
    const primeira = carregarSdkMercadoPago();
    const morta = tags()[0] as HTMLScriptElement;
    morta.dispatchEvent(new Event("error"));
    await expect(primeira).rejects.toThrow(
      "Não foi possível carregar o pagamento.",
    );
    expect(morta.isConnected).toBe(false);
    expect(tags()).toHaveLength(0);

    // A nova tentativa recomeça do zero: tag nova, promessa nova.
    const segunda = carregarSdkMercadoPago();
    expect(segunda).not.toBe(primeira);
    const nova = tags();
    expect(nova).toHaveLength(1);
    expect(nova[0]).not.toBe(morta);
    expect((nova[0] as HTMLScriptElement).src).toBe(
      "https://sdk.mercadopago.com/js/v2",
    );
    definirMercadoPago(function MercadoPago() {});
    (nova[0] as HTMLScriptElement).dispatchEvent(new Event("load"));
    await expect(segunda).resolves.toBeUndefined();
  });

  it("falha de uma tag adotada também a remove e rejeita", async () => {
    const existente = document.createElement("script");
    existente.dataset.mpSdk = "1";
    document.head.appendChild(existente);
    const { carregarSdkMercadoPago } = await modulo();
    const promessa = carregarSdkMercadoPago();
    existente.dispatchEvent(new Event("error"));
    await expect(promessa).rejects.toThrow();
    expect(existente.isConnected).toBe(false);
  });
});

// Wi-Fi de portal cativo ou bloqueador de anúncio: o endereço do SDK responde
// 200 com corpo vazio (ou uma página de login). O `<script>` dispara `load` —
// não `error` — e `MercadoPago` nunca vira construtor. Tratar isso como
// sucesso travava o "Tentar de novo" para sempre (nova chamada reaproveitava a
// promessa "carregada" e o `new MercadoPago(...)` quebrava de novo).
describe("carregarSdkMercadoPago — `load` sem o SDK de verdade", () => {
  it("load SEM MercadoPago rejeita, REMOVE a tag e a nova tentativa baixa uma tag nova", async () => {
    const { carregarSdkMercadoPago } = await modulo();
    const primeira = carregarSdkMercadoPago();
    const vazia = tags()[0] as HTMLScriptElement;
    vazia.dispatchEvent(new Event("load"));
    await expect(primeira).rejects.toThrow(
      "Não foi possível carregar o pagamento.",
    );
    expect(vazia.isConnected).toBe(false);
    expect(tags()).toHaveLength(0);

    // A nova tentativa NÃO reaproveita a "carregada": tag nova, promessa nova.
    const segunda = carregarSdkMercadoPago();
    expect(segunda).not.toBe(primeira);
    const nova = tags();
    expect(nova).toHaveLength(1);
    expect(nova[0]).not.toBe(vazia);
    expect((nova[0] as HTMLScriptElement).src).toBe(
      "https://sdk.mercadopago.com/js/v2",
    );

    // E, quando agora o SDK de verdade chega, a nova tentativa se recupera.
    definirMercadoPago(function MercadoPago() {});
    (nova[0] as HTMLScriptElement).dispatchEvent(new Event("load"));
    await expect(segunda).resolves.toBeUndefined();
  });

  it("MercadoPago que existe mas não é construtor (stub de portal) também rejeita", async () => {
    definirMercadoPago({});
    const { carregarSdkMercadoPago } = await modulo();
    const promessa = carregarSdkMercadoPago();
    const tag = tags()[0] as HTMLScriptElement;
    tag.dispatchEvent(new Event("load"));
    await expect(promessa).rejects.toThrow(
      "Não foi possível carregar o pagamento.",
    );
    expect(tag.isConnected).toBe(false);
  });

  it("tag adotada que carrega vazia também é removida e rejeita", async () => {
    const existente = document.createElement("script");
    existente.dataset.mpSdk = "1";
    document.head.appendChild(existente);
    const { carregarSdkMercadoPago } = await modulo();
    const promessa = carregarSdkMercadoPago();
    existente.dispatchEvent(new Event("load"));
    await expect(promessa).rejects.toThrow();
    expect(existente.isConnected).toBe(false);
  });

  it("com prazo informado, o load vazio rejeita SEM marcar tempo limite e libera nova tentativa", async () => {
    const { carregarSdkMercadoPago } = await modulo();
    const primeira = carregarSdkMercadoPago({ prazoMs: 10_000 });
    const vazia = tags()[0] as HTMLScriptElement;
    vazia.dispatchEvent(new Event("load"));
    const erro = await primeira.then(
      () => null,
      (e: unknown) => e as Error & { tempoLimite?: boolean },
    );
    expect(erro).toBeInstanceOf(Error);
    expect(erro?.tempoLimite).toBeUndefined();
    expect(tags()).toHaveLength(0);

    const segunda = carregarSdkMercadoPago({ prazoMs: 10_000 });
    expect(segunda).not.toBe(primeira);
    expect(tags()).toHaveLength(1);
    definirMercadoPago(function MercadoPago() {});
    (tags()[0] as HTMLScriptElement).dispatchEvent(new Event("load"));
    await expect(segunda).resolves.toBeUndefined();
  });

  it("controle: load COM MercadoPago função resolve, e a segunda chamada reaproveita (sem tag nova)", async () => {
    definirMercadoPago(function MercadoPago() {});
    const { carregarSdkMercadoPago } = await modulo();
    const primeira = carregarSdkMercadoPago();
    (tags()[0] as HTMLScriptElement).dispatchEvent(new Event("load"));
    await expect(primeira).resolves.toBeUndefined();
    await expect(carregarSdkMercadoPago()).resolves.toBeUndefined();
    expect(tags()).toHaveLength(1);
  });
});
