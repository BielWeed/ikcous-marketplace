// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ArmazenamentoComCota } from "./helpers/armazenamento-com-cota";
vi.mock("@/lib/env-valores", () => ({
  lerSupabaseUrl: () => "https://falso.supabase.co/",
  lerChaveSupabase: () => "chave-publica-falsa",
}));
beforeEach(() => {
  vi.resetModules();
  sessionStorage.clear();
  history.replaceState({ view: "auth", from: "checkout" }, "", "/auth");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  sessionStorage.clear();
  history.replaceState(null, "", "/");
});
it("settings usa a mesma URL e chave pública da loja e exige true booleano", async () => {
  const fetchFalso = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ external: { google: true } }),
  });
  vi.stubGlobal("fetch", fetchFalso);
  const { googleLigadoNestaLoja } = await import("@/lib/google-login");
  expect(await googleLigadoNestaLoja()).toBe(true);
  expect(await googleLigadoNestaLoja()).toBe(true);
  expect(fetchFalso).toHaveBeenCalledTimes(1);
  expect(fetchFalso).toHaveBeenCalledWith(
    "https://falso.supabase.co/auth/v1/settings",
    {
      headers: { apikey: "chave-publica-falsa" },
      signal: expect.any(AbortSignal),
    },
  );
});
it.each([
  { ok: false, json: async () => ({ external: { google: true } }) },
  { ok: true, json: async () => ({ external: { google: "true" } }) },
  { ok: true, json: async () => ({ external: {} }) },
  { ok: true, json: async () => null },
  {
    ok: true,
    json: async () => {
      throw new Error("json inválido");
    },
  },
])("não liga Google com resposta inválida (%j)", async (resposta) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(resposta));
  const { googleLigadoNestaLoja } = await import("@/lib/google-login");
  expect(await googleLigadoNestaLoja()).toBe(false);
});
const RESPOSTA_LIGADO = {
  ok: true,
  json: async () => ({ external: { google: true } }),
};
// Falha/timeout NÃO é a loja dizendo "Google desligado": guardar false aqui
// escondia o botão pelo resto da vida da página (app instalado fica dias
// aberto) em rede lenta. Só resposta de verdade é guardada; falha tenta de
// novo, no máximo a cada 30 s para não martelar o banco.
it.each(["fetch", "corpo"])(
  "prazo cobre %s pendurado, aborta e NÃO guarda false: tenta de novo depois de 30 s",
  async (onde) => {
    vi.useFakeTimers();
    const pendente = new Promise(() => {});
    const fetchFalso = vi
      .fn()
      .mockReturnValueOnce(
        onde === "fetch"
          ? pendente
          : Promise.resolve({ ok: true, json: () => pendente }),
      )
      .mockResolvedValue(RESPOSTA_LIGADO);
    vi.stubGlobal("fetch", fetchFalso);
    const { googleLigadoNestaLoja, mensagemComDicaGoogle } = await import(
      "@/lib/google-login"
    );
    const resultado = googleLigadoNestaLoja();
    await vi.advanceTimersByTimeAsync(3000);
    expect(await resultado).toBe(false);
    expect(fetchFalso.mock.calls[0][1].signal.aborted).toBe(true);
    expect(mensagemComDicaGoogle("Senha errada.")).toBe("Senha errada.");
    // Dentro dos 30 s: não martela o banco.
    expect(await googleLigadoNestaLoja()).toBe(false);
    expect(fetchFalso).toHaveBeenCalledTimes(1);
    // Passados os 30 s: tenta de novo e, agora respondendo, o botão volta.
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await googleLigadoNestaLoja()).toBe(true);
    expect(fetchFalso).toHaveBeenCalledTimes(2);
    expect(mensagemComDicaGoogle("Senha errada.")).toContain("botão do Google");
    // E a resposta de verdade fica guardada.
    expect(await googleLigadoNestaLoja()).toBe(true);
    expect(fetchFalso).toHaveBeenCalledTimes(2);
  },
);
it.each([
  ["rede caiu (fetch rejeita)", () => Promise.reject(new TypeError("rede"))],
  ["servidor com erro (ok false)", () => Promise.resolve({ ok: false })],
  [
    "corpo inválido (json lança)",
    () =>
      Promise.resolve({
        ok: true,
        json: async () => {
          throw new Error("json inválido");
        },
      }),
  ],
])(
  "%s não guarda false: a próxima tentativa depois de 30 s refaz a consulta",
  async (_nome, falha) => {
    vi.useFakeTimers();
    const fetchFalso = vi
      .fn()
      .mockImplementationOnce(falha)
      .mockResolvedValue(RESPOSTA_LIGADO);
    vi.stubGlobal("fetch", fetchFalso);
    const { googleLigadoNestaLoja } = await import("@/lib/google-login");
    expect(await googleLigadoNestaLoja()).toBe(false);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await googleLigadoNestaLoja()).toBe(true);
    expect(fetchFalso).toHaveBeenCalledTimes(2);
  },
);
// A janela é de exatamente 30 s: 29,999 s depois da falha ainda não martela o
// banco; 30 s depois refaz a consulta.
it("a janela de nova tentativa é de 30 s: 29,999 s depois não consulta, 30 s depois consulta", async () => {
  vi.useFakeTimers();
  const fetchFalso = vi
    .fn()
    .mockRejectedValueOnce(new TypeError("rede"))
    .mockResolvedValue(RESPOSTA_LIGADO);
  vi.stubGlobal("fetch", fetchFalso);
  const { googleLigadoNestaLoja } = await import("@/lib/google-login");
  expect(await googleLigadoNestaLoja()).toBe(false);
  expect(fetchFalso).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(29_999);
  expect(await googleLigadoNestaLoja()).toBe(false);
  expect(fetchFalso).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(await googleLigadoNestaLoja()).toBe(true);
  expect(fetchFalso).toHaveBeenCalledTimes(2);
});
it("a loja responder que o Google está desligado continua guardado, sem nova consulta", async () => {
  vi.useFakeTimers();
  const fetchFalso = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ external: { google: false } }),
  });
  vi.stubGlobal("fetch", fetchFalso);
  const { googleLigadoNestaLoja } = await import("@/lib/google-login");
  expect(await googleLigadoNestaLoja()).toBe(false);
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(await googleLigadoNestaLoja()).toBe(false);
  expect(fetchFalso).toHaveBeenCalledTimes(1);
});
it("chamadas ao mesmo tempo dividem uma consulta só", async () => {
  const fetchFalso = vi.fn().mockResolvedValue(RESPOSTA_LIGADO);
  vi.stubGlobal("fetch", fetchFalso);
  const { googleLigadoNestaLoja } = await import("@/lib/google-login");
  const [um, dois] = await Promise.all([
    googleLigadoNestaLoja(),
    googleLigadoNestaLoja(),
  ]);
  expect([um, dois]).toEqual([true, true]);
  expect(fetchFalso).toHaveBeenCalledTimes(1);
});
it.each([
  "?error=access_denied&error_description=privado",
  "#error=access_denied&error_description=privado&error_code=provider_error",
])(
  "cancelar tem mensagem tranquila e limpa só os parâmetros de erro (%s)",
  async (erro) => {
    const { guardarDestinoGoogle, retomarDestinoGoogle } = await import(
      "@/lib/google-login"
    );
    expect(guardarDestinoGoogle()).toBe(`${location.origin}/auth`);
    history.replaceState(null, "", `/auth${erro}`);
    const retorno = retomarDestinoGoogle();
    expect(retorno.mensagem).toContain("cancelada");
    expect(retorno.checkout).toBe(true);
    expect(history.state.from).toBe("checkout");
    expect(location.href).not.toContain("error");
    expect(location.href).not.toContain("privado");
  },
);
it("sucesso preserva o hash que o SDK precisa para obter sessão", async () => {
  const { guardarDestinoGoogle, retomarDestinoGoogle } = await import(
    "@/lib/google-login"
  );
  guardarDestinoGoogle();
  history.replaceState(
    null,
    "",
    "/auth#access_token=falso&refresh_token=falso",
  );
  expect(retomarDestinoGoogle()).toMatchObject({
    iniciado: true,
    checkout: true,
    mensagem: null,
  });
  expect(location.hash).toContain("access_token=falso");
});
it("pedido com id sobrevive sem expor id no redirectTo", async () => {
  history.replaceState(
    { view: "auth", from: "order-details", id: "pedido-falso" },
    "",
    "/auth",
  );
  const { guardarDestinoGoogle, retomarDestinoGoogle } = await import(
    "@/lib/google-login"
  );
  expect(guardarDestinoGoogle()).not.toContain("pedido-falso");
  history.replaceState(null, "", "/auth");
  retomarDestinoGoogle();
  expect(history.state).toMatchObject({
    from: "order-details",
    id: "pedido-falso",
  });
});
it("destino adulterado não abre painel nem endereço externo", async () => {
  history.replaceState({ view: "auth", requested: "admin" }, "", "/auth");
  const { guardarDestinoGoogle, retomarDestinoGoogle } = await import(
    "@/lib/google-login"
  );
  guardarDestinoGoogle();
  history.replaceState(null, "", "/auth");
  retomarDestinoGoogle();
  expect(history.state.from).toBe("profile");
});
it("retorno guardado adulterado não retoma o painel depois do Google", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-18T12:00:00Z"));
  sessionStorage.setItem(
    "ikcous_google_retorno_v1",
    JSON.stringify({
      quando: Date.now(),
      estado: { view: "auth", requested: "admin" },
    }),
  );
  history.replaceState(null, "", "/auth");
  const { retomarDestinoGoogle } = await import("@/lib/google-login");
  const retorno = retomarDestinoGoogle();

  expect(retorno.iniciado).toBe(true);
  expect(history.state?.view).toBe("auth");
  expect(history.state?.from).not.toBe("admin");
  expect(retorno.estado?.from).not.toBe("admin");
});
it.each(["https://fora.invalid/roubar", "/checkout", "javascript:alert(1)"])(
  "endereço de volta nunca vem de next (%s)",
  async (next) => {
    history.replaceState({ view: "auth", from: "checkout", next }, "", "/auth");
    const { guardarDestinoGoogle } = await import("@/lib/google-login");
    expect(guardarDestinoGoogle()).toBe(`${location.origin}/auth`);
  },
);
it("sessionStorage cheio (setItem lança): guardar o destino não impede de entrar com o Google", async () => {
  vi.stubGlobal("sessionStorage", new ArmazenamentoComCota(0));
  const { guardarDestinoGoogle, retomarDestinoGoogle } = await import(
    "@/lib/google-login"
  );
  expect(() => guardarDestinoGoogle()).not.toThrow();
  expect(guardarDestinoGoogle()).toBe(`${location.origin}/auth`);
  // Sem destino guardado, a volta não lembra de onde veio, mas não lança.
  history.replaceState(null, "", "/auth#access_token=falso");
  expect(() => retomarDestinoGoogle()).not.toThrow();
});
it("sessionStorage com o ACESSO bloqueado: guardar o destino não impede de entrar com o Google", async () => {
  const original = Object.getOwnPropertyDescriptor(
    globalThis,
    "sessionStorage",
  );
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    get() {
      throw new DOMException("The operation is insecure.", "SecurityError");
    },
  });
  try {
    const { guardarDestinoGoogle } = await import("@/lib/google-login");
    expect(guardarDestinoGoogle()).toBe(`${location.origin}/auth`);
  } finally {
    if (original) Object.defineProperty(globalThis, "sessionStorage", original);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  }
});
it("estado vencido ou armazenamento bloqueado não quebra a entrada", async () => {
  const { guardarDestinoGoogle, retomarDestinoGoogle } = await import(
    "@/lib/google-login"
  );
  guardarDestinoGoogle();
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 31 * 60 * 1000);
  expect(retomarDestinoGoogle().iniciado).toBe(false);
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("bloqueado");
  });
  expect(() => retomarDestinoGoogle()).not.toThrow();
});
