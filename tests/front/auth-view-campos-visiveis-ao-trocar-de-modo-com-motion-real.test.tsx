// @vitest-environment jsdom
//
// Regressão de Framer Motion real sob <StrictMode> em AuthView:
// em motion-dom@12.34.1, filhos <motion.* variants={itemVariants}> montados
// condicionalmente sem `initial` e `animate` próprios ficam presos em
// `opacity: 0; transform: translateY(20px)` ao alternar modos de tela
// (login -> forgot -> login, /auth?modo=recuperar -> Entrar,
// new-password -> login/forgot).
import { AuthView } from "@/views/shared/AuthView";
import { StrictMode, act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const authState = vi.hoisted(() => ({
  user: null as { id: string; email?: string } | null,
  isPasswordRecovery: false,
  linkDeRecuperacaoVencido: false,
  linkDeConfirmacaoVencido: false,
  logout: vi.fn(),
  setIsPasswordRecovery: vi.fn(),
  limparLinkDeRecuperacaoVencido: vi.fn(),
  limparLinkDeConfirmacaoVencido: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: authState.user,
    login: vi.fn(),
    loginComGoogle: vi.fn(),
    mensagemRetornoGoogle: null,
    restaurarDestinoGoogle: vi.fn(),
    signUp: vi.fn(),
    resetPassword: vi.fn(),
    updatePassword: vi.fn(),
    logout: authState.logout,
    resendConfirmationEmail: vi.fn(),
    isPasswordRecovery: authState.isPasswordRecovery,
    setIsPasswordRecovery: authState.setIsPasswordRecovery,
    linkDeRecuperacaoVencido: authState.linkDeRecuperacaoVencido,
    limparLinkDeRecuperacaoVencido: authState.limparLinkDeRecuperacaoVencido,
    linkDeConfirmacaoVencido: authState.linkDeConfirmacaoVencido,
    limparLinkDeConfirmacaoVencido: authState.limparLinkDeConfirmacaoVencido,
  }),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { storeName: "Loja Fictícia" } }),
}));

vi.mock("@/lib/google-login", () => ({
  googleLigadoNestaLoja: vi.fn().mockResolvedValue(false),
  mensagemComDicaGoogle: vi.fn((m: string) => m),
  navegadorInternoDaMeta: vi.fn(() => false),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let raiz: Root;
let host: HTMLDivElement;

// `framer-motion` registra o listener de `prefers-reduced-motion` uma única vez
// por módulo (`initPrefersReducedMotion`). Mantemos a mesma MediaQueryList
// mutável e notificamos os listeners registrados ao alternar a preferência.
const listenersMovimentoReduzido = new Set<() => void>();
const mqlMovimentoReduzido = {
  matches: false,
  media: "(prefers-reduced-motion: reduce)",
  onchange: null as (() => void) | null,
  addEventListener: (_evento: string, cb: () => void) => {
    listenersMovimentoReduzido.add(cb);
  },
  removeEventListener: (_evento: string, cb: () => void) => {
    listenersMovimentoReduzido.delete(cb);
  },
  addListener: (cb: () => void) => {
    listenersMovimentoReduzido.add(cb);
  },
  removeListener: (cb: () => void) => {
    listenersMovimentoReduzido.delete(cb);
  },
  dispatchEvent: vi.fn(() => true),
};

function definirMovimentoReduzido(reduzirMovimento: boolean) {
  mqlMovimentoReduzido.matches = reduzirMovimento;
  for (const cb of listenersMovimentoReduzido) {
    cb();
  }
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) =>
      query.includes("prefers-reduced-motion")
        ? mqlMovimentoReduzido
        : {
            matches: false,
            media: query,
            onchange: null,
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
            addListener: vi.fn(),
            removeListener: vi.fn(),
            dispatchEvent: vi.fn(() => true),
          },
    ),
  );
}

async function aguardarAnimacao() {
  for (let i = 0; i < 35; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
  }
}

async function clicarBotao(texto: string) {
  const botao = [...host.querySelectorAll("button")].find(
    (elemento) => elemento.textContent?.trim() === texto,
  );
  expect(botao, `botão "${texto}" deveria existir`).toBeDefined();
  await act(async () => {
    botao!.click();
  });
}

function containerAnimadoDoCampo(id: string): HTMLElement {
  const input = host.querySelector<HTMLInputElement>(`#${id}`);
  expect(input, `campo #${id} deveria estar montado`).not.toBeNull();
  const container = input!.closest<HTMLElement>("div.space-y-2");
  expect(
    container,
    `container motion.div do campo #${id} deveria existir`,
  ).not.toBeNull();
  return container!;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  window.history.replaceState({}, "", "/auth");
  authState.user = null;
  authState.isPasswordRecovery = false;
  authState.linkDeRecuperacaoVencido = false;
  authState.linkDeConfirmacaoVencido = false;
  authState.logout.mockResolvedValue(undefined);
  definirMovimentoReduzido(false);
  host = document.createElement("div");
  document.body.appendChild(host);
  raiz = createRoot(host);
});

afterEach(() => {
  act(() => raiz.unmount());
  host.remove();
  window.history.replaceState({}, "", "/");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("AuthView — campos condicionais visíveis com framer-motion real em StrictMode", () => {
  it("login -> forgot -> login: campo de Senha não fica preso em opacity: 0", async () => {
    await act(async () => {
      raiz.render(
        <StrictMode>
          <AuthView onNavigate={vi.fn()} />
        </StrictMode>,
      );
    });
    await aguardarAnimacao();

    await clicarBotao("Esqueceu?");
    expect(host.querySelector("#password")).toBeNull();

    await clicarBotao("Entrar");
    await aguardarAnimacao();

    const containerSenha = containerAnimadoDoCampo("password");
    expect(containerSenha.style.opacity).toBe("1");
  });

  it("/auth?modo=recuperar -> Entrar: campo de Senha montado depois não fica preso em opacity: 0", async () => {
    window.history.replaceState({}, "", "/auth?modo=recuperar");
    await act(async () => {
      raiz.render(
        <StrictMode>
          <AuthView onNavigate={vi.fn()} />
        </StrictMode>,
      );
    });
    await aguardarAnimacao();
    expect(host.querySelector("#password")).toBeNull();

    await clicarBotao("Entrar");
    await aguardarAnimacao();

    const containerSenha = containerAnimadoDoCampo("password");
    expect(containerSenha.style.opacity).toBe("1");
  });

  it("new-password -> login: campo de E-mail não fica preso em opacity: 0", async () => {
    authState.isPasswordRecovery = true;
    authState.user = { id: "conta-1", email: "cliente@fixture.invalid" };
    authState.logout.mockImplementation(async () => {
      authState.isPasswordRecovery = false;
      authState.user = null;
    });

    await act(async () => {
      raiz.render(
        <StrictMode>
          <AuthView onNavigate={vi.fn()} />
        </StrictMode>,
      );
    });
    await aguardarAnimacao();
    expect(host.querySelector("#email")).toBeNull();

    await clicarBotao("Entrar");
    await aguardarAnimacao();

    const containerEmail = containerAnimadoDoCampo("email");
    expect(containerEmail.style.opacity).toBe("1");
  });

  it("new-password -> forgot (sessão de recuperação encerrada): campo de E-mail não fica preso em opacity: 0", async () => {
    authState.isPasswordRecovery = true;
    authState.user = { id: "conta-1", email: "cliente@fixture.invalid" };

    await act(async () => {
      raiz.render(
        <StrictMode>
          <AuthView onNavigate={vi.fn()} />
        </StrictMode>,
      );
    });
    await aguardarAnimacao();
    expect(host.querySelector("#email")).toBeNull();

    authState.isPasswordRecovery = false;
    authState.user = null;
    await act(async () => {
      raiz.render(
        <StrictMode>
          <AuthView onNavigate={vi.fn()} />
        </StrictMode>,
      );
    });
    await aguardarAnimacao();

    const containerEmail = containerAnimadoDoCampo("email");
    expect(containerEmail.style.opacity).toBe("1");
  });

  it("com prefers-reduced-motion: reduce, campo de Senha reaparece imediatamente visível", async () => {
    definirMovimentoReduzido(true);
    await act(async () => {
      raiz.render(
        <StrictMode>
          <AuthView onNavigate={vi.fn()} />
        </StrictMode>,
      );
    });
    await clicarBotao("Esqueceu?");
    await clicarBotao("Entrar");

    const containerSenha = containerAnimadoDoCampo("password");
    expect(containerSenha.style.opacity).not.toBe("0");
  });
});
