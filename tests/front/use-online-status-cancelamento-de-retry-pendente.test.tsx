// @vitest-environment jsdom
//
// `useOnlineStatus` / `useConnectionDiagnostics`: um 502/erro de rede agenda
// uma re-sonda de confirmação em 1500 ms (`retryTimeoutId`). Se nesse meio
// tempo chega outro gatilho (`online`, `visibilitychange`, ou `offline`), o
// retry anterior precisa ser cancelado — senão vaza timer, dispara duas
// re-sondas concorrentes, sobrescreve `retryTimeoutId` (impedindo `stop()` de
// cancelar o segundo), ou marca offline após um `200 OK` já confirmado.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

async function importarHookLimpo() {
  vi.resetModules();
  return import("@/hooks/useOnlineStatus");
}

function fetchPendenteAteAbortar() {
  return vi.fn(
    (_url: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("The operation was aborted.", "AbortError"));
        });
      }),
  );
}

describe("useOnlineStatus — cancelamento de retryTimeoutId pendente sem corrida nem vazamento", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("VITE_SUPABASE_URL", "https://exemplo.supabase.co");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "chave-de-teste");
    vi.useFakeTimers();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  function lido(id: string): string {
    return (document.querySelector(`[data-testid="${id}"]`) as HTMLElement)
      .textContent as string;
  }

  async function montar() {
    const { useConnectionDiagnostics } = await importarHookLimpo();
    function Sonda() {
      const { isOffline, quality } = useConnectionDiagnostics();
      return (
        <>
          <span data-testid="offline">{String(isOffline)}</span>
          <span data-testid="quality">{quality}</span>
        </>
      );
    }
    await act(async () => {
      raiz.render(<Sonda />);
    });
  }

  async function avancar(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  it("502 + visibilitychange dentro de 1,5s (outro 502): cancela o 1º retry e agenda só o 2º, sem 2 retries concorrentes", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ status: 502 } as Response)
      .mockResolvedValueOnce({ status: 502 } as Response)
      .mockResolvedValueOnce({ status: 502 } as Response)
      .mockResolvedValue({ status: 502 } as Response);
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");

    await montar();
    await avancar(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(lido("offline")).toBe("false");

    // 500 ms depois (antes do 1º retry em t=1500 ms), a aba dispara nova sonda
    // que também devolve 502: o retry anterior (t=1500) deve ser cancelado e o
    // novo deve valer apenas para t=2000 (500 + 1500).
    await avancar(500);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(lido("offline")).toBe("false");

    // No instante do 1º retry cancelado (t=1500 ms), nada pode disparar.
    await avancar(1000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(lido("offline")).toBe("false");

    // Aos 1999 ms (1499 ms após o 2º 502), ainda não; aos 2000 ms, dispara 1 retry.
    await avancar(499);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await avancar(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(lido("offline")).toBe("true");
  });

  it("502 + visibilitychange (502) + desmontar após t=1500 ms: stop() limpa o 2º retry sem deixar timer órfão", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ status: 502 } as Response);
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");

    await montar();
    await avancar(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await avancar(500);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Avança para t=1600 ms (depois do instante do 1º retry vazado): sem o fix,
    // o 1º retry teria disparado em t=1500 e zerado `retryTimeoutId = null`,
    // deixando o 2º retry (t=2000) órfão quando `stop()` rodar agora.
    await avancar(1100);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await act(async () => {
      raiz.unmount();
    });
    expect(vi.getTimerCount()).toBe(0);

    await avancar(5000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("erro de rede + evento online com 200 OK dentro de 1,5s: cancela o retry pendente e não faz sonda extra em t=1500 ms", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({ status: 200 } as Response)
      // Se um retry vazado disparasse em t=1500 com isRetry=true, este 502
      // único derrubaria falsamente a tela para offline.
      .mockResolvedValueOnce({ status: 502 } as Response);
    vi.stubGlobal("fetch", fetchMock);

    await montar();
    await avancar(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(lido("offline")).toBe("false");

    await avancar(500);
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(lido("offline")).toBe("false");

    // Passa do instante em que o retry anterior (t=1500 ms) teria disparado.
    await avancar(1500);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(lido("offline")).toBe("false");
  });

  it("502 + evento offline (handleOffline) dentro de 1,5s: cancela o retry pendente imediatamente", async () => {
    // Base: 1 timer ativo (heartbeat de 15 s) quando não há retry pendente.
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ status: 200 } as Response),
    );
    await montar();
    await avancar(0);
    const timersSemRetry = vi.getTimerCount();
    await act(async () => {
      raiz.unmount();
    });

    // Agora com 502: além do heartbeat, há 1 timer de retry de 1,5 s armado.
    raiz = createRoot(hospedeiro);
    const fetchMock = vi.fn().mockResolvedValue({ status: 502 } as Response);
    vi.stubGlobal("fetch", fetchMock);
    await montar();
    await avancar(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(timersSemRetry + 1);

    await avancar(500);
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });

    expect(lido("offline")).toBe("true");
    expect(vi.getTimerCount()).toBe(timersSemRetry);

    // Avança além de t=1500 ms: nenhuma re-sonda tardia pode sair.
    await avancar(1500);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("estouro de prazo (3,5s) + evento online com 200 OK durante os 1,5s de espera: cancela retry do catch", async () => {
    const pendente = fetchPendenteAteAbortar();
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(pendente)
      .mockResolvedValueOnce({ status: 200 } as Response)
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetchMock);

    await montar();
    // 1ª sonda estoura o prazo de 3,5 s e agenda retry para t=5000 ms.
    await avancar(3500);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Em t=4000 ms o evento `online` dispara nova sonda que volta 200 OK.
    await avancar(500);
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(lido("offline")).toBe("false");
    expect(lido("quality")).toBe("excellent");

    // Passa de t=5000 ms: o retry do catch foi cancelado e não dispara.
    await avancar(1500);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(lido("offline")).toBe("false");
  });
});
