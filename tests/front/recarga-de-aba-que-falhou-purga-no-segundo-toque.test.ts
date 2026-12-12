// @vitest-environment jsdom
/**
 * LOTE 379 — "Tentar de novo" de aba que falhou em tela de compra:
 *   · 1º toque na janela: tenta ativar SW novo; sem versão nova, reload seco
 *     (não desregistra SW nem apaga cache).
 *   · 2º toque na janela: se a versão nova ainda não assumiu, com rede provada
 *     e sem operação sensível nem trabalho não salvo, executa a purga seletiva
 *     (desregistra SW antigo, apaga SÓ `app-cache-*` e reabre o endereço via
 *     `location.replace`, preservando `ikcous-identidade`, fotos, IndexedDB,
 *     carrinho, sessão, PIX pendente e rascunho).
 *   · 3º toque na janela: "esgotado" (sem laço).
 */
import { marcarOperacaoSensivel } from "@/lib/atualizacao/operacao-sensivel";
import { definirAvaliadorDeMomentoSeguro } from "@/lib/atualizacao/veto-de-recarga";
import {
  CHAVE_RECARGAS_DE_ABA_QUE_FALHOU,
  JANELA_RECARGAS_DE_ABA_QUE_FALHOU_MS,
  PRAZO_DA_PAGINA_SAIR_MS,
  reservarRecargaDeAbaQueFalhou,
  tentarDeNovoAbaQueNaoBaixou,
} from "@/lib/recarga-de-aba-que-falhou";
import { PRAZO_CICLO_DO_SW_MS } from "@/lib/recuperacao-chunk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const UUID_CONTA = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";
const UUID_PEDIDO = "123e4567-e89b-12d3-a456-426614174000";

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

function respostaDeVersaoValida(): Response {
  return new Response(JSON.stringify({ version: "1.0.0-x" }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function respostaDePortalCativo(): Response {
  return new Response("<html>portal cativo</html>", {
    status: 200,
    headers: { "content-type": "text/html" },
  });
}

function instalarSwSemVersaoNova(aoAtualizar?: () => Promise<void>) {
  const update = vi.fn<() => Promise<void>>(async () => {
    if (aoAtualizar) await aoAtualizar();
  });
  const unregister = vi.fn<() => Promise<boolean>>(async () => true);
  const registro = {
    waiting: null,
    installing: null,
    update,
    unregister,
  };
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      getRegistration: vi.fn<() => Promise<typeof registro>>(
        async () => registro,
      ),
      getRegistrations: vi.fn<() => Promise<(typeof registro)[]>>(async () => [
        registro,
      ]),
      addEventListener: vi.fn<() => void>(),
      removeEventListener: vi.fn<() => void>(),
    },
  });
  return { registro, update, unregister };
}

function instalarCaches(nomes: string[]) {
  const apagados: string[] = [];
  const keys = vi.fn<() => Promise<string[]>>(async () => [...nomes]);
  const del = vi.fn<(nome: string) => Promise<boolean>>(async (nome) => {
    apagados.push(nome);
    return true;
  });
  vi.stubGlobal("caches", { keys, delete: del });
  return { apagados, keys, del };
}

function instalarIndexedDB() {
  const deleteDatabase = vi.fn<(nome: string) => void>();
  vi.stubGlobal("indexedDB", { deleteDatabase });
  return { deleteDatabase };
}

const reloadEspiao = vi.fn<() => void>();
const replaceEspiao = vi.fn<(url: string) => void>();

async function tocar() {
  const promessa = tentarDeNovoAbaQueNaoBaixou();
  await vi.advanceTimersByTimeAsync(
    PRAZO_DA_PAGINA_SAIR_MS + PRAZO_CICLO_DO_SW_MS + 5000,
  );
  return promessa;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("localStorage", criarStorage());
  vi.stubGlobal("sessionStorage", criarStorage());
  reloadEspiao.mockReset();
  replaceEspiao.mockReset();
  Object.defineProperty(window, "location", {
    configurable: true,
    value: {
      ...window.location,
      pathname: "/checkout",
      search: "?source=pwa",
      reload: reloadEspiao,
      replace: replaceEspiao,
    },
  });
  vi.stubGlobal(
    "fetch",
    vi.fn<() => Promise<Response>>(async () => respostaDeVersaoValida()),
  );
});

afterEach(() => {
  definirAvaliadorDeMomentoSeguro(null);
  Reflect.deleteProperty(navigator, "serviceWorker");
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Tentar de novo — purga seletiva no 2º toque da janela", () => {
  it("1º toque recarrega; 2º purga; 3º esgota", async () => {
    const sw = instalarSwSemVersaoNova();
    const { apagados } = instalarCaches([
      "app-cache-v1",
      "ikcous-identidade",
      "supabase-images-cache",
    ]);
    const { deleteDatabase } = instalarIndexedDB();
    // Tela de compra (ex.: carrinho/checkout) vetando sem operação sensível.
    definirAvaliadorDeMomentoSeguro(() => false);

    // Dados que precisam sobreviver à purga seletiva.
    localStorage.setItem("marketplace_cart_v1", '[{"id":"p1"}]');
    localStorage.setItem("sb-loja-auth-token", "sessao-ativa");
    const chavePix = `ikcous:checkout-pedido-pendente:${UUID_CONTA}`;
    sessionStorage.setItem(chavePix, UUID_PEDIDO);
    sessionStorage.setItem("ikcous-rascunho-do-checkout-v1", '{"nome":"Ana"}');

    // 1º toque: tenta SW, sem versão nova cai no reload seco (nada apagado).
    const r1 = await tocar();
    expect(r1).toBe("pagina-ficou");
    expect(sw.update).toHaveBeenCalledTimes(1);
    expect(reloadEspiao).toHaveBeenCalledTimes(1);
    expect(replaceEspiao).not.toHaveBeenCalled();
    expect(sw.unregister).not.toHaveBeenCalled();
    expect(apagados).toEqual([]);
    expect(deleteDatabase).not.toHaveBeenCalled();

    // 2º toque: SW ainda sem versão nova → purga seletiva com location.replace.
    const r2 = await tocar();
    expect(r2).toBe("pagina-ficou");
    expect(sw.update).toHaveBeenCalledTimes(2);
    expect(sw.unregister).toHaveBeenCalledTimes(1);
    expect(apagados).toEqual(["app-cache-v1"]);
    expect(replaceEspiao).toHaveBeenCalledTimes(1);
    expect(replaceEspiao).toHaveBeenCalledWith("/checkout?source=pwa");
    expect(reloadEspiao).toHaveBeenCalledTimes(1);
    expect(deleteDatabase).not.toHaveBeenCalled();
    expect(localStorage.getItem("pwa_reload_reason")).toBe(
      "recuperacao-erro-modulo",
    );

    // Carrinho, sessão, PIX pendente e rascunho continuam intactos.
    expect(localStorage.getItem("marketplace_cart_v1")).toBe('[{"id":"p1"}]');
    expect(localStorage.getItem("sb-loja-auth-token")).toBe("sessao-ativa");
    expect(sessionStorage.getItem(chavePix)).toBe(UUID_PEDIDO);
    expect(sessionStorage.getItem("ikcous-rascunho-do-checkout-v1")).toBe(
      '{"nome":"Ana"}',
    );

    // 3º toque na mesma janela: esgotado, sem nova purga nem recarga.
    const r3 = await tocar();
    expect(r3).toBe("esgotado");
    expect(sw.unregister).toHaveBeenCalledTimes(1);
    expect(apagados).toEqual(["app-cache-v1"]);
    expect(replaceEspiao).toHaveBeenCalledTimes(1);
    expect(reloadEspiao).toHaveBeenCalledTimes(1);
  });

  it("operação sensível no 2º toque: nada é apagado", async () => {
    const sw = instalarSwSemVersaoNova();
    const { apagados } = instalarCaches(["app-cache-v1", "ikcous-identidade"]);
    definirAvaliadorDeMomentoSeguro(() => false);
    sessionStorage.setItem(
      CHAVE_RECARGAS_DE_ABA_QUE_FALHOU,
      JSON.stringify({ inicio: Date.now(), count: 1 }),
    );

    const desmarcar = marcarOperacaoSensivel("envio-de-pedido");
    try {
      const resultado = await tocar();
      expect(resultado).toBe("pagina-ficou");
      expect(sw.unregister).not.toHaveBeenCalled();
      expect(apagados).toEqual([]);
      expect(replaceEspiao).not.toHaveBeenCalled();
      expect(reloadEspiao).not.toHaveBeenCalled();
      const guarda = JSON.parse(
        sessionStorage.getItem(CHAVE_RECARGAS_DE_ABA_QUE_FALHOU) ?? "{}",
      ) as { count: number };
      expect(guarda.count).toBe(1);
    } finally {
      desmarcar();
    }
  });

  it("operação sensível iniciada no update() barra a purga", async () => {
    let desmarcar: (() => void) | undefined;
    const sw = instalarSwSemVersaoNova(async () => {
      desmarcar = marcarOperacaoSensivel("pagamento-em-voo");
    });
    const { apagados } = instalarCaches(["app-cache-v1", "ikcous-identidade"]);
    definirAvaliadorDeMomentoSeguro(() => false);
    sessionStorage.setItem(
      CHAVE_RECARGAS_DE_ABA_QUE_FALHOU,
      JSON.stringify({ inicio: Date.now(), count: 1 }),
    );

    try {
      const tentativa = tentarDeNovoAbaQueNaoBaixou();
      await vi.advanceTimersByTimeAsync(0);
      const resultado = await Promise.race([
        tentativa,
        Promise.resolve("travou" as const),
      ]);

      expect(resultado).toBe("pagina-ficou");
      expect(sw.unregister).not.toHaveBeenCalled();
      expect(apagados).toEqual([]);
      expect(replaceEspiao).not.toHaveBeenCalled();
      expect(reloadEspiao).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      desmarcar?.();
    }
  });

  it("trabalho não salvo no 2º toque: nada é apagado", async () => {
    const sw = instalarSwSemVersaoNova();
    const { apagados } = instalarCaches(["app-cache-v1", "ikcous-identidade"]);
    definirAvaliadorDeMomentoSeguro(
      () => false,
      () => true,
    );
    sessionStorage.setItem(
      CHAVE_RECARGAS_DE_ABA_QUE_FALHOU,
      JSON.stringify({ inicio: Date.now(), count: 1 }),
    );

    const resultado = await tocar();
    expect(resultado).toBe("pagina-ficou");
    expect(sw.unregister).not.toHaveBeenCalled();
    expect(apagados).toEqual([]);
    expect(replaceEspiao).not.toHaveBeenCalled();
    expect(reloadEspiao).not.toHaveBeenCalled();
  });

  it("portal cativo no 2º toque: sem-rede e nada apagado", async () => {
    const sw = instalarSwSemVersaoNova();
    const { apagados } = instalarCaches(["app-cache-v1", "ikcous-identidade"]);
    definirAvaliadorDeMomentoSeguro(() => false);
    sessionStorage.setItem(
      CHAVE_RECARGAS_DE_ABA_QUE_FALHOU,
      JSON.stringify({ inicio: Date.now(), count: 1 }),
    );
    const buscar = vi
      .fn<() => Promise<Response>>()
      .mockResolvedValueOnce(respostaDeVersaoValida())
      .mockResolvedValueOnce(respostaDePortalCativo());
    vi.stubGlobal("fetch", buscar);

    const resultado = await tocar();
    expect(resultado).toBe("sem-rede");
    expect(sw.unregister).not.toHaveBeenCalled();
    expect(apagados).toEqual([]);
    expect(replaceEspiao).not.toHaveBeenCalled();
    expect(reloadEspiao).not.toHaveBeenCalled();
  });

  it("tela abandonada durante a sonda: nada é apagado", async () => {
    const sw = instalarSwSemVersaoNova();
    const { apagados } = instalarCaches(["app-cache-v1", "ikcous-identidade"]);
    definirAvaliadorDeMomentoSeguro(() => false);
    sessionStorage.setItem(
      CHAVE_RECARGAS_DE_ABA_QUE_FALHOU,
      JSON.stringify({ inicio: Date.now(), count: 1 }),
    );
    const controle = new AbortController();
    const buscar = vi
      .fn<() => Promise<Response>>()
      .mockResolvedValueOnce(respostaDeVersaoValida())
      .mockImplementationOnce(async () => {
        controle.abort();
        return respostaDeVersaoValida();
      });
    vi.stubGlobal("fetch", buscar);

    const tentativa = tentarDeNovoAbaQueNaoBaixou(controle.signal);
    await vi.advanceTimersByTimeAsync(
      PRAZO_DA_PAGINA_SAIR_MS + PRAZO_CICLO_DO_SW_MS + 5000,
    );

    expect(await tentativa).toBe("pagina-ficou");
    expect(buscar).toHaveBeenCalledTimes(2);
    expect(sw.unregister).not.toHaveBeenCalled();
    expect(apagados).toEqual([]);
    expect(replaceEspiao).not.toHaveBeenCalled();
    expect(reloadEspiao).not.toHaveBeenCalled();
  });

  it("a guarda informa 1, 2, null e recomeça em 1", () => {
    const t0 = 1_000_000;
    expect(reservarRecargaDeAbaQueFalhou(t0)).toBe(1);
    expect(reservarRecargaDeAbaQueFalhou(t0 + 1000)).toBe(2);
    expect(reservarRecargaDeAbaQueFalhou(t0 + 2000)).toBeNull();
    expect(
      reservarRecargaDeAbaQueFalhou(t0 + JANELA_RECARGAS_DE_ABA_QUE_FALHOU_MS),
    ).toBe(1);
  });
});
