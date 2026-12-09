// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env-valores", () => ({
  lerSupabaseUrl: () => "https://falso.supabase.co/",
  lerChaveSupabase: () => "chave-publica-falsa",
}));

class PublicKeyCredentialStub {}

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("PublicKeyCredential", PublicKeyCredentialStub);
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
    "Mozilla/5.0 (Linux; Android 13; Pixel) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36",
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("passkey-login — sonda e mensagens", () => {
  it("liga somente com passkeys_enabled === true, usa cache e permite resetar", async () => {
    const fetchFalso = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ passkeys_enabled: true }),
    });
    vi.stubGlobal("fetch", fetchFalso);

    const { passkeyLigadoNestaLoja, resetarCachePasskey } = await import(
      "@/lib/passkey-login"
    );

    expect(await passkeyLigadoNestaLoja()).toBe(true);
    expect(await passkeyLigadoNestaLoja()).toBe(true);
    expect(fetchFalso).toHaveBeenCalledTimes(1);
    expect(fetchFalso).toHaveBeenCalledWith(
      "https://falso.supabase.co/auth/v1/settings",
      {
        headers: { apikey: "chave-publica-falsa" },
        signal: expect.any(AbortSignal),
      },
    );

    resetarCachePasskey();
    expect(await passkeyLigadoNestaLoja()).toBe(true);
    expect(fetchFalso).toHaveBeenCalledTimes(2);
  });

  it.each([
    { ok: false, json: async () => ({ passkeys_enabled: true }) },
    { ok: true, json: async () => ({ passkeys_enabled: false }) },
    { ok: true, json: async () => ({ passkeys_enabled: "true" }) },
    { ok: true, json: async () => ({}) },
    { ok: true, json: async () => null },
    {
      ok: true,
      json: async () => {
        throw new Error("json inválido");
      },
    },
  ])("não liga passkey com resposta inválida (%j)", async (resposta) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(resposta));
    const { passkeyLigadoNestaLoja } = await import("@/lib/passkey-login");
    expect(await passkeyLigadoNestaLoja()).toBe(false);
  });

  it("não liga e nunca lança quando o fetch falha", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("sem rede")));
    const { passkeyLigadoNestaLoja } = await import("@/lib/passkey-login");
    await expect(passkeyLigadoNestaLoja()).resolves.toBe(false);
  });

  it.each(["fetch", "corpo"] as const)(
    "prazo de 3 s cobre %s pendurado, aborta e cacheia false",
    async (onde) => {
      vi.useFakeTimers();
      const pendente = new Promise(() => {});
      const fetchFalso = vi
        .fn()
        .mockReturnValue(
          onde === "fetch"
            ? pendente
            : Promise.resolve({ ok: true, json: () => pendente }),
        );
      vi.stubGlobal("fetch", fetchFalso);

      const { passkeyLigadoNestaLoja } = await import("@/lib/passkey-login");
      const resultado = passkeyLigadoNestaLoja();
      await vi.advanceTimersByTimeAsync(3000);

      expect(await resultado).toBe(false);
      expect(fetchFalso.mock.calls[0][1].signal.aborted).toBe(true);
      expect(await passkeyLigadoNestaLoja()).toBe(false);
      expect(fetchFalso).toHaveBeenCalledTimes(1);
    },
  );

  it("sem window.PublicKeyCredential devolve false sem chamar a rede", async () => {
    vi.stubGlobal("PublicKeyCredential", undefined);
    const fetchFalso = vi.fn();
    vi.stubGlobal("fetch", fetchFalso);

    const { passkeyLigadoNestaLoja } = await import("@/lib/passkey-login");
    expect(await passkeyLigadoNestaLoja()).toBe(false);
    expect(fetchFalso).not.toHaveBeenCalled();
  });

  it.each([
    "Instagram",
    "FBAN/FBIOS",
    "FBAV/123",
    "BytedanceWebview",
    "Mozilla/5.0 (Linux; Android 13; Pixel; wv)",
  ])(
    "em navegador embutido (%s) devolve false sem chamar a rede",
    async (ua) => {
      vi.spyOn(navigator, "userAgent", "get").mockReturnValue(ua);
      const fetchFalso = vi.fn();
      vi.stubGlobal("fetch", fetchFalso);

      const { passkeyLigadoNestaLoja } = await import("@/lib/passkey-login");
      expect(await passkeyLigadoNestaLoja()).toBe(false);
      expect(fetchFalso).not.toHaveBeenCalled();
    },
  );

  it("traduz erros de passkey para português simples sem jargão bruto", async () => {
    const { mensagemDoErroDePasskey } = await import("@/lib/passkey-login");

    expect(mensagemDoErroDePasskey({ code: "ERROR_CEREMONY_ABORTED" })).toBe(
      "Tudo bem, você pode tentar de novo quando quiser.",
    );
    expect(
      mensagemDoErroDePasskey(new DOMException("cancelado", "NotAllowedError")),
    ).toBe("Tudo bem, você pode tentar de novo quando quiser.");
    expect(
      mensagemDoErroDePasskey({
        message: "falha",
        cause: { name: "AbortError" },
      }),
    ).toBe("Tudo bem, você pode tentar de novo quando quiser.");

    expect(
      mensagemDoErroDePasskey({ code: "webauthn_challenge_expired" }),
    ).toBe("Demorou demais. Toque de novo.");

    expect(
      mensagemDoErroDePasskey({ code: "webauthn_verification_failed" }),
    ).toBe(
      "Não deu certo neste aparelho. Entre com sua senha ou pelo Google e cadastre a digital de novo.",
    );

    const semSuporte = mensagemDoErroDePasskey(
      new Error("Browser does not support WebAuthn"),
    );
    expect(semSuporte).toContain("navegador");
    expect(semSuporte).not.toContain("WebAuthn");

    expect(mensagemDoErroDePasskey({ name: "InvalidStateError" })).toBe(
      "Este aparelho já está cadastrado para esta conta.",
    );

    const generico = mensagemDoErroDePasskey(
      new Error("SQLSTATE 42P01 raw internal detail"),
    );
    expect(generico).toContain("digital ou rosto");
    expect(generico).not.toContain("SQLSTATE");
  });

  it("normaliza a lista de passkeys em array direto ou envelope", async () => {
    const { extrairListaDePasskeys } = await import("@/lib/passkey-login");

    expect(
      extrairListaDePasskeys([
        {
          id: "pk-1",
          friendly_name: "Celular",
          created_at: "2026-12-01T12:00:00Z",
        },
        { id: "" },
        null,
      ]),
    ).toEqual([
      {
        id: "pk-1",
        friendly_name: "Celular",
        created_at: "2026-12-01T12:00:00Z",
      },
    ]);

    expect(
      extrairListaDePasskeys({
        passkeys: [
          {
            id: "pk-2",
            friendlyName: "Notebook",
            createdAt: "2026-12-02T12:00:00Z",
          },
        ],
      }),
    ).toEqual([
      {
        id: "pk-2",
        friendly_name: "Notebook",
        created_at: "2026-12-02T12:00:00Z",
      },
    ]);

    expect(extrairListaDePasskeys(null)).toEqual([]);
  });
});

describe("passkey-login — aparelhos Apple ficam de fora na estreia", () => {
  it.each([
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
    "Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
  ])("não liga e nem consulta a loja em %s", async (agente) => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(agente);
    const fetchFalso = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ passkeys_enabled: true }),
    });
    vi.stubGlobal("fetch", fetchFalso);
    const { passkeyLigadoNestaLoja, ehAparelhoApple } = await import(
      "@/lib/passkey-login"
    );
    expect(ehAparelhoApple()).toBe(true);
    expect(await passkeyLigadoNestaLoja()).toBe(false);
    expect(fetchFalso).not.toHaveBeenCalled();
  });

  it.each([
    [
      "Windows",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
    ],
    [
      "Android",
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
    ],
  ])("%s continua ligando", async (_nome, ua) => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(ua);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ passkeys_enabled: true }),
      }),
    );
    const { passkeyLigadoNestaLoja, ehAparelhoApple } = await import(
      "@/lib/passkey-login"
    );
    expect(ehAparelhoApple()).toBe(false);
    expect(await passkeyLigadoNestaLoja()).toBe(true);
  });
});
