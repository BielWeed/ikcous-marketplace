// @vitest-environment jsdom
//
// Blindagem de desmontagem (montadoRef + cancelamento de timers) em TransportadorasCard:
//   - Unmount durante `salvarLigados` (sucesso, recusa `ligados_mudaram`, rejeição
//     e estouro de prazo) não dispara `toast`, `haptic`, nova leitura nem atualização de
//     estado pós-unmount — preservando 100% do valor de retorno/exceção para o chamador.
//   - `<StrictMode>` remonta normalmente e mantém `salvarLigados` funcional.
//   - Unmount durante `carregar`, `listarServicos`, `testarProvedor` e `salvarProvedor`
//     (resolução e rejeição) não dispara `toast` nem `haptic` após o unmount.
//   - Fechar a folha (`CartaoDoProvedor`) e desmontar em seguida cancela o timer de foco.
import { erroDeConsultaSemResposta } from "@/lib/prazo-da-requisicao";
import { type ReactNode, StrictMode, act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { invoke, toastMock, hapticMock, descartarCache } = vi.hoisted(() => ({
  invoke: vi.fn(),
  toastMock: { success: vi.fn(), error: vi.fn() },
  hapticMock: {
    light: vi.fn(),
    medium: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
  },
  descartarCache: vi.fn(),
}));

vi.mock("@/components/admin/primitivos/FolhaDoPainel", () => ({
  FolhaDoPainel: ({
    aberta,
    onFechar,
    children,
  }: {
    aberta: boolean;
    onFechar: () => void;
    children: ReactNode;
  }) =>
    aberta ? (
      <div role="dialog">
        <button type="button" aria-label="Fechar" onClick={onFechar}>
          Fechar
        </button>
        {children}
      </div>
    ) : null,
}));

// Este arquivo testa o unmount com fake timers (`vi.getTimerCount() === 0` no
// timer de foco): o comportamento real do Voltar da folha tem suíte própria.
vi.mock("@/hooks/useVoltarFechaAFolha", () => ({
  useVoltarFechaAFolha: () => () => {},
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => Promise.resolve({ data: [], error: null }),
    }),
    functions: {
      invoke: (...args: unknown[]) => invoke(...(args as [any, any])),
    },
  },
}));

vi.mock("@/lib/revisao-do-frete", () => ({
  descartarCacheDeFreteDoNavegador: () => descartarCache(),
}));

vi.mock("sonner", () => ({
  toast: toastMock,
}));

vi.mock("@/utils/haptic", () => ({
  haptic: hapticMock,
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function criarDeferred<T>() {
  let resolve!: (valor: T) => void;
  let reject!: (erro: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const esperarMicrotarefas = () =>
  new Promise<void>((resolve) => setTimeout(resolve, 0));

const CONFIG_INICIAL = {
  success: true,
  modo: "multi",
  ligados: ["melhor_envio"],
  provedores: {
    melhor_envio: {
      tem_chave: true,
      sandbox: false,
      servicos: null,
      contato_email: "tecnico@loja-ficticia.com.br",
    },
    superfrete: {
      tem_chave: false,
      sandbox: false,
      servicos: null,
    },
    frenet: {
      tem_chave: false,
      sandbox: false,
      servicos: null,
    },
  },
};

describe("TransportadorasCard — blindagem contra unmount e timers pendentes", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    invoke.mockImplementation(async (_fn: string, opcoes: any) => ({
      data:
        opcoes?.body?.action === "ler_configuracao_frete"
          ? CONFIG_INICIAL
          : { success: true },
      error: null,
    }));
    hospedeiro = document.createElement("div");
    document.body.append(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function montarSecao(options?: { strictMode?: boolean }) {
    const { TransportadorasSection } = await import(
      "@/components/admin/settings/TransportadorasCard"
    );
    let acaoAtual: { mudou: boolean; salvar: () => Promise<boolean> } | null =
      null;
    const onLigadosMudou = vi.fn();
    const elemento = (
      <TransportadorasSection
        onSalvarMudou={(acao) => {
          acaoAtual = acao;
        }}
        onLigadosMudou={onLigadosMudou}
      />
    );
    await act(async () => {
      raiz.render(
        options?.strictMode ? <StrictMode>{elemento}</StrictMode> : elemento,
      );
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
    return {
      getAcao: () => acaoAtual,
      onLigadosMudou,
    };
  }

  function limparEspioesDeFeedback() {
    toastMock.success.mockClear();
    toastMock.error.mockClear();
    hapticMock.light.mockClear();
    hapticMock.medium.mockClear();
    hapticMock.success.mockClear();
    hapticMock.error.mockClear();
  }

  it("unmount durante salvarLigados (sucesso) não dispara toast/haptic e preserva retorno true", async () => {
    const { getAcao, onLigadosMudou } = await montarSecao();
    await act(async () => {
      hospedeiro
        .querySelector<HTMLButtonElement>('[aria-label="Ligar Melhor Envio"]')!
        .click();
    });
    expect(getAcao()?.mudou).toBe(true);

    const pendente = criarDeferred<{ data: any; error: any }>();
    invoke.mockImplementationOnce(() => pendente.promise);

    let promessaSalvar!: Promise<boolean>;
    await act(async () => {
      promessaSalvar = getAcao()!.salvar();
    });

    limparEspioesDeFeedback();
    onLigadosMudou.mockClear();

    await act(async () => {
      raiz.unmount();
    });

    await act(async () => {
      pendente.resolve({ data: { success: true, ligados: [] }, error: null });
      await expect(promessaSalvar).resolves.toBe(true);
    });

    expect(toastMock.success).not.toHaveBeenCalled();
    expect(toastMock.error).not.toHaveBeenCalled();
    expect(hapticMock.success).not.toHaveBeenCalled();
    expect(hapticMock.error).not.toHaveBeenCalled();
    expect(onLigadosMudou).not.toHaveBeenCalled();
  });

  it("unmount durante salvarLigados (ligados_mudaram) não dispara toast/haptic/recarrega e retorna false", async () => {
    const { getAcao } = await montarSecao();
    await act(async () => {
      hospedeiro
        .querySelector<HTMLButtonElement>('[aria-label="Ligar Melhor Envio"]')!
        .click();
    });

    const pendente = criarDeferred<{ data: any; error: any }>();
    invoke.mockImplementationOnce(() => pendente.promise);

    let promessaSalvar!: Promise<boolean>;
    await act(async () => {
      promessaSalvar = getAcao()!.salvar();
    });

    limparEspioesDeFeedback();
    const chamadasAntes = invoke.mock.calls.length;

    await act(async () => {
      raiz.unmount();
    });

    await act(async () => {
      pendente.resolve({
        data: { success: false, motivo: "ligados_mudaram" },
        error: null,
      });
      await expect(promessaSalvar).resolves.toBe(false);
    });

    expect(toastMock.error).not.toHaveBeenCalled();
    expect(hapticMock.error).not.toHaveBeenCalled();
    expect(invoke.mock.calls.length).toBe(chamadasAntes);
  });

  it("unmount durante salvarLigados (rejeição) não dispara toast/haptic e retorna false", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { getAcao } = await montarSecao();
    await act(async () => {
      hospedeiro
        .querySelector<HTMLButtonElement>('[aria-label="Ligar Melhor Envio"]')!
        .click();
    });

    const pendente = criarDeferred<{ data: any; error: any }>();
    invoke.mockImplementationOnce(() => pendente.promise);

    let promessaSalvar!: Promise<boolean>;
    await act(async () => {
      promessaSalvar = getAcao()!.salvar();
    });

    limparEspioesDeFeedback();

    await act(async () => {
      raiz.unmount();
    });

    await act(async () => {
      pendente.reject(new Error("Falha de rede"));
      await expect(promessaSalvar).resolves.toBe(false);
    });

    expect(toastMock.error).not.toHaveBeenCalled();
    expect(hapticMock.error).not.toHaveBeenCalled();
  });

  it("unmount durante salvarLigados (estouro de prazo) preserva erro para o chamador sem setState pós-unmount", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { getAcao } = await montarSecao();
    await act(async () => {
      hospedeiro
        .querySelector<HTMLButtonElement>('[aria-label="Ligar Melhor Envio"]')!
        .click();
    });

    const pendente = criarDeferred<{ data: any; error: any }>();
    invoke.mockImplementationOnce(() => pendente.promise);

    let promessaSalvar!: Promise<boolean>;
    await act(async () => {
      promessaSalvar = getAcao()!.salvar();
    });

    limparEspioesDeFeedback();

    await act(async () => {
      raiz.unmount();
    });

    const erroPrazo = erroDeConsultaSemResposta("Prazo esgotado");
    await act(async () => {
      pendente.reject(erroPrazo);
      await expect(promessaSalvar).rejects.toBe(erroPrazo);
    });

    expect(toastMock.error).not.toHaveBeenCalled();
    expect(hapticMock.error).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("StrictMode remonta normalmente e salvarLigados continua funcionando", async () => {
    const { getAcao } = await montarSecao({ strictMode: true });
    await act(async () => {
      hospedeiro
        .querySelector<HTMLButtonElement>('[aria-label="Ligar Melhor Envio"]')!
        .click();
    });

    invoke.mockResolvedValueOnce({
      data: { success: true, ligados: [] },
      error: null,
    });

    limparEspioesDeFeedback();

    let resultado = false;
    await act(async () => {
      resultado = await getAcao()!.salvar();
    });

    expect(resultado).toBe(true);
    expect(hapticMock.success).toHaveBeenCalledTimes(1);
    expect(toastMock.success).toHaveBeenCalledWith(
      "Provedores atualizados!",
      expect.any(Object),
    );
  });

  it("unmount durante testarProvedor (sucesso) não dispara toast pós-unmount", async () => {
    await montarSecao();
    await act(async () => {
      hospedeiro
        .querySelector<HTMLButtonElement>('[aria-label="Melhor Envio"]')!
        .click();
    });

    const pendente = criarDeferred<{ data: any; error: any }>();
    invoke.mockImplementationOnce(() => pendente.promise);

    const botaoTestar = [
      ...document.querySelectorAll<HTMLButtonElement>("button"),
    ].find((b) => b.textContent?.includes("Testar"))!;

    await act(async () => {
      botaoTestar.click();
    });

    limparEspioesDeFeedback();

    await act(async () => {
      raiz.unmount();
    });

    await act(async () => {
      pendente.resolve({ data: { success: true }, error: null });
      await esperarMicrotarefas();
    });

    expect(toastMock.success).not.toHaveBeenCalled();
    expect(toastMock.error).not.toHaveBeenCalled();
  });

  it("unmount durante testarProvedor (rejeição) não dispara toast pós-unmount", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await montarSecao();
    await act(async () => {
      hospedeiro
        .querySelector<HTMLButtonElement>('[aria-label="Melhor Envio"]')!
        .click();
    });

    const pendente = criarDeferred<{ data: any; error: any }>();
    invoke.mockImplementationOnce(() => pendente.promise);

    const botaoTestar = [
      ...document.querySelectorAll<HTMLButtonElement>("button"),
    ].find((b) => b.textContent?.includes("Testar"))!;

    await act(async () => {
      botaoTestar.click();
    });

    limparEspioesDeFeedback();

    await act(async () => {
      raiz.unmount();
    });

    await act(async () => {
      pendente.reject(new Error("Erro no teste"));
      await esperarMicrotarefas();
    });

    expect(toastMock.error).not.toHaveBeenCalled();
  });

  it("unmount durante salvarProvedor (sucesso) não dispara toast/haptic nem recarrega após unmount", async () => {
    await montarSecao();
    await act(async () => {
      hospedeiro
        .querySelector<HTMLButtonElement>('[aria-label="Melhor Envio"]')!
        .click();
    });

    const pendente = criarDeferred<{ data: any; error: any }>();
    invoke.mockImplementationOnce(() => pendente.promise);

    const botaoSalvar = [
      ...document.querySelectorAll<HTMLButtonElement>("button"),
    ].find((b) => b.textContent?.includes("Salvar transportadora"))!;

    await act(async () => {
      botaoSalvar.click();
    });

    limparEspioesDeFeedback();
    const chamadasAntes = invoke.mock.calls.length;

    await act(async () => {
      raiz.unmount();
    });

    await act(async () => {
      pendente.resolve({ data: { success: true }, error: null });
      await esperarMicrotarefas();
    });

    expect(toastMock.success).not.toHaveBeenCalled();
    expect(toastMock.error).not.toHaveBeenCalled();
    expect(hapticMock.success).not.toHaveBeenCalled();
    expect(hapticMock.error).not.toHaveBeenCalled();
    expect(invoke.mock.calls.length).toBe(chamadasAntes);
  });

  it("unmount durante salvarProvedor (rejeição) não dispara toast/haptic após unmount", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await montarSecao();
    await act(async () => {
      hospedeiro
        .querySelector<HTMLButtonElement>('[aria-label="Melhor Envio"]')!
        .click();
    });

    const pendente = criarDeferred<{ data: any; error: any }>();
    invoke.mockImplementationOnce(() => pendente.promise);

    const botaoSalvar = [
      ...document.querySelectorAll<HTMLButtonElement>("button"),
    ].find((b) => b.textContent?.includes("Salvar transportadora"))!;

    await act(async () => {
      botaoSalvar.click();
    });

    limparEspioesDeFeedback();

    await act(async () => {
      raiz.unmount();
    });

    await act(async () => {
      pendente.reject(new Error("Falha ao salvar"));
      await esperarMicrotarefas();
    });

    expect(toastMock.error).not.toHaveBeenCalled();
    expect(hapticMock.error).not.toHaveBeenCalled();
  });

  it("unmount durante listarServicos (falha) não dispara toast pós-unmount", async () => {
    await montarSecao();
    await act(async () => {
      hospedeiro
        .querySelector<HTMLButtonElement>('[aria-label="Melhor Envio"]')!
        .click();
    });

    const pendente = criarDeferred<{ data: any; error: any }>();
    invoke.mockImplementationOnce(() => pendente.promise);

    const botaoServicos = [
      ...document.querySelectorAll<HTMLButtonElement>("button"),
    ].find((b) => b.textContent?.includes("Ver serviços da conta"))!;

    await act(async () => {
      botaoServicos.click();
    });

    limparEspioesDeFeedback();

    await act(async () => {
      raiz.unmount();
    });

    await act(async () => {
      pendente.resolve({
        data: { success: false, error: "Erro na lista" },
        error: null,
      });
      await esperarMicrotarefas();
    });

    expect(toastMock.error).not.toHaveBeenCalled();
  });

  it("unmount durante carga inicial não dispara onLigadosMudou pós-unmount", async () => {
    const pendente = criarDeferred<{ data: any; error: any }>();
    invoke.mockImplementationOnce(() => pendente.promise);

    const { TransportadorasSection } = await import(
      "@/components/admin/settings/TransportadorasCard"
    );
    const onLigadosMudou = vi.fn();

    await act(async () => {
      raiz.render(<TransportadorasSection onLigadosMudou={onLigadosMudou} />);
    });

    await act(async () => {
      raiz.unmount();
    });

    await act(async () => {
      pendente.resolve({ data: CONFIG_INICIAL, error: null });
      await esperarMicrotarefas();
    });

    expect(onLigadosMudou).not.toHaveBeenCalled();
  });

  it("desmontar logo após fechar folha do provedor cancela o timer pendente de foco", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { TransportadorasSection } = await import(
      "@/components/admin/settings/TransportadorasCard"
    );

    await act(async () => {
      raiz.render(<TransportadorasSection />);
    });
    await act(async () => {
      await vi.runAllTimersAsync();
    });

    await act(async () => {
      hospedeiro
        .querySelector<HTMLButtonElement>('[aria-label="Melhor Envio"]')!
        .click();
    });

    const botaoFechar = document.querySelector<HTMLButtonElement>(
      '[role="dialog"] [aria-label="Fechar"]',
    )!;
    expect(botaoFechar).toBeTruthy();

    await act(async () => {
      botaoFechar.click();
    });

    await act(async () => {
      raiz.unmount();
    });

    expect(vi.getTimerCount()).toBe(0);
  });
});
