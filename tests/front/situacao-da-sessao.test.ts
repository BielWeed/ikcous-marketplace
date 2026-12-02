import { situacaoDaSessao } from "@/lib/situacao-da-sessao";
import { supabase } from "@/lib/supabase";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `situacaoDaSessao` decide a frase de quem teve um 404/403 de uma edge: só
 * "sem_sessao" (o SDK leu o armazenamento e não há sessão) autoriza dizer
 * "sua sessão venceu". Qualquer dúvida é "nao_sei", e "não sei" nunca vira
 * "sessão venceu".
 */
vi.mock("@/lib/supabase", () => ({
  supabase: { auth: { getSession: vi.fn() } },
}));

const getSession = () => vi.mocked(supabase.auth.getSession);

describe("situacaoDaSessao", () => {
  beforeEach(() => {
    getSession().mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("há sessão com token: com_sessao", async () => {
    getSession().mockResolvedValue({
      data: { session: { access_token: "jwt", user: { id: "u1" } } },
      error: null,
    } as never);

    expect(await situacaoDaSessao()).toBe("com_sessao");
  });

  it("o SDK leu e não há sessão: sem_sessao", async () => {
    getSession().mockResolvedValue({
      data: { session: null },
      error: null,
    } as never);

    expect(await situacaoDaSessao()).toBe("sem_sessao");
  });

  it("a renovação do token falhou por rede (sessão nula + erro): sem_sessao — o token não serve", async () => {
    getSession().mockResolvedValue({
      data: { session: null },
      error: { name: "AuthRetryableFetchError", message: "fetch failed" },
    } as never);

    expect(await situacaoDaSessao()).toBe("sem_sessao");
  });

  it("o SDK lançou: nao_sei", async () => {
    getSession().mockRejectedValue(new Error("storage indisponível"));

    expect(await situacaoDaSessao()).toBe("nao_sei");
  });

  it("o SDK devolveu algo torto (sem `data`): nao_sei", async () => {
    getSession().mockResolvedValue({} as never);

    expect(await situacaoDaSessao()).toBe("nao_sei");
  });

  it("sessão sem token utilizável: nao_sei (não afirma nem uma coisa nem outra)", async () => {
    getSession().mockResolvedValue({
      data: { session: { access_token: "", user: { id: "u1" } } },
      error: null,
    } as never);

    expect(await situacaoDaSessao()).toBe("nao_sei");
  });

  it("o SDK pendurou: passados 5 s, nao_sei (a tela não espera para sempre)", async () => {
    vi.useFakeTimers();
    getSession().mockReturnValue(new Promise(() => {}) as never);

    const pendente = situacaoDaSessao();
    await vi.advanceTimersByTimeAsync(4_999);
    let resolveu = false;
    void pendente.then(() => {
      resolveu = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(resolveu).toBe(false);

    await vi.advanceTimersByTimeAsync(2);
    expect(await pendente).toBe("nao_sei");
  });
});
