// @vitest-environment jsdom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { invoke, toast } = vi.hoisted(() => ({
  invoke: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({ select: () => Promise.resolve({ data: [], error: null }) }),
    functions: {
      invoke: (...args: unknown[]) => invoke(...(args as [string, unknown])),
    },
  },
}));

vi.mock("@/lib/revisao-do-frete", () => ({
  descartarCacheDeFreteDoNavegador: vi.fn(),
}));

vi.mock("sonner", () => ({ toast }));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function esperarMicrotarefas(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const RESPOSTA_INICIAL = {
  success: true,
  modo: "multi",
  ligados: ["frenet"],
  provedores: {
    melhor_envio: {
      tem_chave: true,
      sandbox: false,
      contato_email: "me@loja.com",
      servicos: null,
    },
    superfrete: {
      tem_chave: true,
      sandbox: false,
      contato_email: "sf@loja.com",
      servicos: null,
    },
    frenet: { tem_chave: true, sandbox: false, servicos: null },
  },
};

const RESPOSTA_SEM_CHAVE = {
  success: true,
  modo: "multi",
  ligados: [],
  provedores: {
    melhor_envio: { tem_chave: false, sandbox: false, servicos: null },
    superfrete: { tem_chave: false, sandbox: false, servicos: null },
    frenet: { tem_chave: false, sandbox: false, servicos: null },
  },
};

describe("TransportadorasSection — proteção contra duplo clique por provedor", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.restoreAllMocks();
  });

  async function abrir() {
    const { TransportadorasSection } = await import(
      "./apoio/transportadoras-isoladas"
    );
    await act(async () => {
      raiz.render(<TransportadorasSection />);
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
  }

  const botoesTestar = () =>
    [...hospedeiro.querySelectorAll("button")].filter((b) =>
      /^Testar$/.test(b.textContent?.trim() ?? ""),
    ) as HTMLButtonElement[];

  const botoesSalvar = () =>
    [...hospedeiro.querySelectorAll("button")].filter((b) =>
      /^Salvar transportadora$/.test(b.textContent?.trim() ?? ""),
    ) as HTMLButtonElement[];

  function digitar(input: HTMLInputElement, valor: string) {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set;
    setter?.call(input, valor);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }

  it("duplo clique síncrono em Salvar no mesmo provedor dispara 1 única chamada", async () => {
    const pendente = deferred<{ data: unknown; error: null }>();
    invoke.mockImplementation(
      (_n: string, opcoes: { body?: { action?: string } }) => {
        if (opcoes?.body?.action === "ler_configuracao_frete") {
          return Promise.resolve({ data: RESPOSTA_INICIAL, error: null });
        }
        if (opcoes?.body?.action === "save_credentials") {
          return pendente.promise;
        }
        return Promise.resolve({ data: { success: true }, error: null });
      },
    );

    await abrir();
    const salvarFrenet = botoesSalvar()[2];
    expect(salvarFrenet).toBeDefined();

    await act(async () => {
      salvarFrenet.click();
      salvarFrenet.click();
    });

    const chamadasSalvar = invoke.mock.calls.filter(
      ([, op]) =>
        (op as { body?: { action?: string } })?.body?.action ===
        "save_credentials",
    );
    expect(chamadasSalvar).toHaveLength(1);

    await act(async () => {
      pendente.resolve({ data: { success: true }, error: null });
      await esperarMicrotarefas();
    });
  });

  it("duplo clique síncrono em Testar no mesmo provedor dispara 1 única chamada", async () => {
    const pendente = deferred<{ data: unknown; error: null }>();
    invoke.mockImplementation(
      (_n: string, opcoes: { body?: { action?: string } }) => {
        if (opcoes?.body?.action === "ler_configuracao_frete") {
          return Promise.resolve({ data: RESPOSTA_INICIAL, error: null });
        }
        if (opcoes?.body?.action === "test_credentials") {
          return pendente.promise;
        }
        return Promise.resolve({ data: { success: true }, error: null });
      },
    );

    await abrir();
    const testarFrenet = botoesTestar()[2];
    expect(testarFrenet).toBeDefined();

    await act(async () => {
      testarFrenet.click();
      testarFrenet.click();
    });

    const chamadasTestar = invoke.mock.calls.filter(
      ([, op]) =>
        (op as { body?: { action?: string } })?.body?.action ===
        "test_credentials",
    );
    expect(chamadasTestar).toHaveLength(1);

    await act(async () => {
      pendente.resolve({
        data: { success: true, servicosTestados: [] },
        error: null,
      });
      await esperarMicrotarefas();
    });
  });

  it("enquanto um provedor salva, Testar dele fica desabilitado e outro provedor segue independente", async () => {
    const pendenteFrenet = deferred<{ data: unknown; error: null }>();
    const pendenteMe = deferred<{ data: unknown; error: null }>();

    invoke.mockImplementation(
      (
        _n: string,
        opcoes: { body?: { action?: string; provider?: string } },
      ) => {
        if (opcoes?.body?.action === "ler_configuracao_frete") {
          return Promise.resolve({ data: RESPOSTA_INICIAL, error: null });
        }
        if (
          opcoes?.body?.action === "save_credentials" &&
          opcoes?.body?.provider === "frenet"
        ) {
          return pendenteFrenet.promise;
        }
        if (
          opcoes?.body?.action === "test_credentials" &&
          opcoes?.body?.provider === "melhor_envio"
        ) {
          return pendenteMe.promise;
        }
        return Promise.resolve({ data: { success: true }, error: null });
      },
    );

    await abrir();
    const salvarFrenet = botoesSalvar()[2];
    const testarFrenet = botoesTestar()[2];
    const testarMe = botoesTestar()[0];

    await act(async () => {
      salvarFrenet.click();
      // Clique síncrono imediato em Testar do mesmo provedor não deve disparar
      testarFrenet.click();
    });

    expect(testarFrenet.disabled).toBe(true);
    const testesFrenet = invoke.mock.calls.filter(
      ([, op]) =>
        (op as { body?: { action?: string; provider?: string } })?.body
          ?.action === "test_credentials" &&
        (op as { body?: { provider?: string } })?.body?.provider === "frenet",
    );
    expect(testesFrenet).toHaveLength(0);

    // Outro provedor (Melhor Envio) continua independente
    expect(testarMe.disabled).toBe(false);
    await act(async () => {
      testarMe.click();
    });
    const testesMe = invoke.mock.calls.filter(
      ([, op]) =>
        (op as { body?: { action?: string; provider?: string } })?.body
          ?.action === "test_credentials" &&
        (op as { body?: { provider?: string } })?.body?.provider ===
          "melhor_envio",
    );
    expect(testesMe).toHaveLength(1);

    await act(async () => {
      pendenteFrenet.resolve({ data: { success: true }, error: null });
      pendenteMe.resolve({
        data: { success: true, servicosTestados: [] },
        error: null,
      });
      await esperarMicrotarefas();
    });
  });

  it("falha de validação em Salvar não trava a ref para o próximo salvamento válido", async () => {
    invoke.mockImplementation(
      (_n: string, opcoes: { body?: { action?: string } }) => {
        if (opcoes?.body?.action === "ler_configuracao_frete") {
          return Promise.resolve({ data: RESPOSTA_SEM_CHAVE, error: null });
        }
        return Promise.resolve({ data: { success: true }, error: null });
      },
    );

    await abrir();
    const salvarFrenet = botoesSalvar()[2];

    // 1º clique sem chave: cai no early return de validação
    await act(async () => {
      salvarFrenet.click();
    });
    expect(toast.error).toHaveBeenCalledWith(
      "Cole a chave de acesso desta transportadora antes de salvar.",
    );

    // Preenche a chave e tenta salvar novamente: ref NÃO pode ter ficado travada
    const campoChaveFrenet = hospedeiro.querySelector(
      "#chave-frenet",
    ) as HTMLInputElement;
    await act(async () => {
      digitar(campoChaveFrenet, "token-valido-123");
    });

    await act(async () => {
      botoesSalvar()[2].click();
      await esperarMicrotarefas();
    });

    const chamadasSalvar = invoke.mock.calls.filter(
      ([, op]) =>
        (op as { body?: { action?: string } })?.body?.action ===
        "save_credentials",
    );
    expect(chamadasSalvar).toHaveLength(1);
  });

  it("falha de validação em Testar (e-mail inválido) não trava a ref para o próximo teste válido", async () => {
    invoke.mockImplementation(
      (_n: string, opcoes: { body?: { action?: string } }) => {
        if (opcoes?.body?.action === "ler_configuracao_frete") {
          return Promise.resolve({ data: RESPOSTA_INICIAL, error: null });
        }
        return Promise.resolve({
          data: { success: true, servicosTestados: [] },
          error: null,
        });
      },
    );

    await abrir();
    const emailMe = hospedeiro.querySelector(
      "#email-contato-melhor_envio",
    ) as HTMLInputElement;
    await act(async () => {
      digitar(emailMe, "email-invalido");
    });

    await act(async () => {
      botoesTestar()[0].click();
    });
    expect(toast.error).toHaveBeenCalled();

    await act(async () => {
      digitar(emailMe, "valido@loja.com");
    });
    await act(async () => {
      botoesTestar()[0].click();
      await esperarMicrotarefas();
    });

    const chamadasTestar = invoke.mock.calls.filter(
      ([, op]) =>
        (op as { body?: { action?: string } })?.body?.action ===
        "test_credentials",
    );
    expect(chamadasTestar).toHaveLength(1);
  });
});
