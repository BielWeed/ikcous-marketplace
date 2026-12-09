// @vitest-environment jsdom
import { act, useContext, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  signInWithPasskey: vi.fn(),
  registerPasskey: vi.fn(),
  getSession: vi.fn(),
  getUser: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: mocks.getSession,
      getUser: mocks.getUser,
      onAuthStateChange: vi
        .fn()
        .mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } }),
      signInWithOAuth: vi.fn(),
      signInWithPassword: vi.fn(),
      signInWithPasskey: mocks.signInWithPasskey,
      registerPasskey: mocks.registerPasskey,
    },
    rpc: vi.fn().mockResolvedValue({ data: false, error: null }),
    from: vi.fn().mockReturnValue({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: null, error: null }),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    }),
  },
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: {} }),
}));

vi.mock("@/lib/cpf-da-conta", () => ({
  gravarPerfilDaConta: vi.fn(),
  gravarCpfDaConta: vi.fn(),
  mensagemFalhaCpf: () => "A conta mudou. Nada foi salvo.",
}));

vi.mock("@/lib/env-valores", () => ({
  lerSupabaseUrl: () => "https://loja-falsa.supabase.co",
  lerChaveSupabase: () => "chave-publica-falsa",
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

// @ts-expect-error flag interna de testes do React.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class PublicKeyCredentialStub {}

let root: Root;
let host: HTMLDivElement;

function configurarSettings({
  passkey,
  google = true,
}: {
  passkey: boolean;
  google?: boolean;
}) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        external: { google },
        passkeys_enabled: passkey,
      }),
    }),
  );
}

beforeEach(() => {
  vi.resetModules();
  sessionStorage.clear();
  localStorage.clear();
  history.replaceState(null, "", "/auth");
  mocks.signInWithPasskey.mockReset();
  mocks.registerPasskey.mockReset();
  mocks.getSession.mockReset();
  mocks.getUser.mockReset();
  mocks.getSession.mockResolvedValue({ data: { session: null }, error: null });
  mocks.getUser.mockResolvedValue({ data: { user: null }, error: null });
  vi.stubGlobal("PublicKeyCredential", PublicKeyCredentialStub);
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla Chrome");
  configurarSettings({ passkey: true, google: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  sessionStorage.clear();
  localStorage.clear();
  history.replaceState(null, "", "/");
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const botao = (texto: string) =>
  [...host.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  );

async function montarAuthView() {
  const { AuthProvider } = await import("@/contexts/AuthContext");
  const { AuthView } = await import("@/views/shared/AuthView");
  await act(async () =>
    root.render(
      <AuthProvider>
        <AuthView onNavigate={vi.fn()} />
      </AuthProvider>,
    ),
  );
  // Aguarda a resolução da sonda assíncrona de settings.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("AuthView — entrada com passkey", () => {
  it("não exibe o botão quando passkeys_enabled é false", async () => {
    configurarSettings({ passkey: false, google: true });
    await montarAuthView();

    expect(botao("Entrar com digital ou rosto")).toBeUndefined();
    expect(botao("Continuar com Google")).toBeDefined();
    expect(botao("ENTRAR AGORA")).toBeDefined();
  });

  it("exibe o botão somente no modo login (nunca em cadastro, recuperar, nova senha nem painel)", async () => {
    await montarAuthView();
    expect(botao("Entrar com digital ou rosto")).toBeDefined();

    await act(async () => botao("CADASTRO")!.click());
    expect(botao("Entrar com digital ou rosto")).toBeUndefined();

    await act(async () => botao("Entrar")!.click());
    expect(botao("Entrar com digital ou rosto")).toBeDefined();

    await act(async () => botao("Esqueceu?")!.click());
    expect(botao("Entrar com digital ou rosto")).toBeUndefined();
  });

  it("não exibe o botão em nova senha (?type=recovery) nem em AdminLoginView", async () => {
    history.replaceState(null, "", "/auth?type=recovery");
    await montarAuthView();
    expect(botao("Entrar com digital ou rosto")).toBeUndefined();

    act(() => root.unmount());
    root = createRoot(host);
    history.replaceState(null, "", "/admin");
    const { AuthProvider } = await import("@/contexts/AuthContext");
    const { AdminLoginView } = await import("@/views/admin/AdminLoginView");
    await act(async () =>
      root.render(
        <AuthProvider>
          <AdminLoginView onLogin={vi.fn()} onNavigate={vi.fn()} />
        </AuthProvider>,
      ),
    );
    expect(botao("Entrar com digital ou rosto")).toBeUndefined();
  });

  it("clicar chama signInWithPasskey; erro ou cancelamento mostra mensagem e mantém e-mail e Google habilitados", async () => {
    let resolver!: (valor: { data: unknown; error: unknown }) => void;
    mocks.signInWithPasskey.mockReturnValueOnce(
      new Promise((resolve) => {
        resolver = resolve;
      }),
    );

    await montarAuthView();
    const btnPasskey = botao("Entrar com digital ou rosto")!;
    expect(btnPasskey.type).toBe("button");

    await act(async () => {
      btnPasskey.click();
      btnPasskey.click();
    });

    expect(mocks.signInWithPasskey).toHaveBeenCalledTimes(1);
    expect(botao("Verificando digital ou rosto")?.disabled).toBe(true);
    // Estado isolado: mesmo durante a cerimônia, e-mail e Google seguem livres.
    expect(botao("Continuar com Google")?.disabled).toBe(false);
    expect(botao("ENTRAR AGORA")?.disabled).toBe(false);

    await act(async () => {
      resolver({
        data: null,
        error: { code: "webauthn_verification_failed" },
      });
    });

    expect(botao("Entrar com digital ou rosto")?.disabled).toBe(false);
    expect(botao("Continuar com Google")?.disabled).toBe(false);
    expect(botao("ENTRAR AGORA")?.disabled).toBe(false);
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(
      "Não deu certo neste aparelho. Entre com sua senha ou pelo Google e cadastre a digital de novo.",
    );

    // Cancelamento pelo usuário também libera tudo com mensagem tranquila.
    mocks.signInWithPasskey.mockResolvedValueOnce({
      data: null,
      error: { code: "ERROR_CEREMONY_ABORTED" },
    });
    await act(async () => botao("Entrar com digital ou rosto")!.click());
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(
      "Tudo bem, você pode tentar de novo quando quiser.",
    );
    expect(botao("Continuar com Google")?.disabled).toBe(false);
    expect(botao("ENTRAR AGORA")?.disabled).toBe(false);
  });

  it("cadastrarPasskey no AuthContext recusa sem sessão", async () => {
    const { AuthContext, AuthProvider } = await import(
      "@/contexts/AuthContext"
    );
    let contexto: {
      cadastrarPasskey: () => Promise<{ ok: boolean; mensagem?: string }>;
    } | null = null;

    function Sonda() {
      const valor = useContext(AuthContext);
      useEffect(() => {
        contexto = valor;
      }, [valor]);
      return null;
    }

    await act(async () =>
      root.render(
        <AuthProvider>
          <Sonda />
        </AuthProvider>,
      ),
    );

    const semSessao = await contexto!.cadastrarPasskey();
    expect(semSessao.ok).toBe(false);
    expect(mocks.registerPasskey).not.toHaveBeenCalled();
  });

  it("cadastrarPasskey no AuthContext chama registerPasskey quando logado", async () => {
    const usuario = { id: "cliente-passkey-1", email: "cliente@example.test" };
    mocks.getSession.mockResolvedValue({
      data: { session: { access_token: "token-falso", user: usuario } },
      error: null,
    });
    mocks.getUser.mockResolvedValue({
      data: { user: usuario },
      error: null,
    });
    mocks.registerPasskey.mockResolvedValue({
      data: { id: "pk-nova", created_at: "2026-12-09T12:00:00Z" },
      error: null,
    });

    const { AuthContext, AuthProvider } = await import(
      "@/contexts/AuthContext"
    );
    let contexto: {
      cadastrarPasskey: () => Promise<{ ok: boolean; mensagem?: string }>;
    } | null = null;

    function Sonda() {
      const valor = useContext(AuthContext);
      useEffect(() => {
        contexto = valor;
      }, [valor]);
      return null;
    }

    await act(async () =>
      root.render(
        <AuthProvider>
          <Sonda />
        </AuthProvider>,
      ),
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const comSessao = await contexto!.cadastrarPasskey();
    expect(comSessao).toEqual({ ok: true });
    expect(mocks.registerPasskey).toHaveBeenCalledTimes(1);
  });
});
