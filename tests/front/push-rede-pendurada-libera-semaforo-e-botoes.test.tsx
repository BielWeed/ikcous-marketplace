// @vitest-environment jsdom
//
// Avisos push em 4G pendurado:
//  - PushNotificationBanner e AvisosDoAparelhoDaCliente (ligar e desligar):
//    chamadas de rede (`pushManager.subscribe`, `subscription.unsubscribe`)
//    têm prazo de 20 s, liberam o botão e o semáforo global `mexendoNaInscricao`
//    e mostram mensagem em português simples.
//  - `Notification.requestPermission()` (janela do sistema) NÃO entra no prazo
//    curto: pode levar 35 s antes de o relógio de rede começar.
//  - Religar silencioso (`supabase.auth.getUser` e `pushManager.subscribe`):
//    também tem prazo de 20 s, libera `mexendoNaInscricao`, não dispara toast
//    e marca `religarFalhou` para retentativa posterior.
import { type ReactElement, act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { upsert, apagar, getUser, dono, toast, usuario } = vi.hoisted(() => ({
  upsert: vi.fn(),
  apagar: vi.fn(),
  getUser: vi.fn(),
  dono: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
  usuario: { id: "cliente-4g" },
}));

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: usuario }) }));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { storeName: "Loja Teste" } }),
}));
vi.mock("@/hooks/useHaCamadaAberta", () => ({
  useHaCamadaAberta: () => false,
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: { getUser },
    from: () => ({ upsert, delete: () => ({ eq: apagar }) }),
  },
}));
vi.mock("@/lib/inscricao-de-push-da-conta", () => ({
  dequemEAInscricao: dono,
}));
vi.mock("sonner", () => ({ toast }));

// @ts-expect-error flag interna do React.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

interface EstadoPush {
  subscription: PushSubscription | null;
  religarFalhou: boolean;
  subscribe: () => Promise<unknown>;
  unsubscribe: () => Promise<boolean>;
}

const PRAZO_REDE_MS = 20_000;
const CHAVE_MARCADOR = `ikcous_push_avisos_ligados:${usuario.id}`;

describe("avisos push — rede pendurada libera semáforo global e botões", () => {
  let raiz: Root;
  let host: HTMLDivElement;
  let atual: EstadoPush;
  let noNavegador: PushSubscription | null;
  let disco: Map<string, string>;
  let getSubscription: ReturnType<typeof vi.fn>;
  let pushSubscribe: ReturnType<typeof vi.fn>;
  let requestPermission: ReturnType<typeof vi.fn>;
  let permissaoAtual: NotificationPermission;
  let usePush: () => EstadoPush;
  let Banner: (props: { currentView?: string }) => ReactElement | null;
  let Cartao: () => ReactElement | null;

  function criarInscricao(endpoint = "https://push.example/aviso-1") {
    return {
      endpoint,
      toJSON: () => ({ endpoint, keys: { p256dh: "p", auth: "a" } }),
      unsubscribe: vi.fn(async () => {
        noNavegador = null;
        return true;
      }),
    } as unknown as PushSubscription;
  }

  beforeEach(async () => {
    vi.resetModules();
    vi.resetAllMocks();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    disco = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => disco.get(k) ?? null,
      setItem: (k: string, v: string) => {
        disco.set(k, v);
      },
      removeItem: (k: string) => {
        disco.delete(k);
      },
      clear: () => {
        disco.clear();
      },
      key: (i: number) => Array.from(disco.keys()).at(i) ?? null,
      get length() {
        return disco.size;
      },
    });
    vi.stubEnv("VITE_VAPID_PUBLIC_KEY", "A".repeat(64));
    vi.spyOn(console, "error").mockImplementation(() => {});
    noNavegador = null;
    permissaoAtual = "granted";
    getSubscription = vi.fn(async () => noNavegador);
    pushSubscribe = vi.fn(async () => {
      const criada = criarInscricao();
      noNavegador = criada;
      return criada;
    });
    requestPermission = vi.fn(async () => permissaoAtual);

    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        ready: Promise.resolve({
          pushManager: {
            getSubscription,
            subscribe: pushSubscribe,
          },
        }),
      },
    });
    vi.stubGlobal("PushManager", class {});
    vi.stubGlobal("Notification", {
      get permission() {
        return permissaoAtual;
      },
      requestPermission,
    });

    getUser.mockResolvedValue({ data: { user: usuario }, error: null });
    dono.mockResolvedValue("esta-conta");
    upsert.mockResolvedValue({ error: null });
    apagar.mockResolvedValue({ error: null });

    ({ usePushNotifications: usePush } = await import(
      "@/hooks/usePushNotifications"
    ));
    ({ PushNotificationBanner: Banner } = await import(
      "@/components/pwa/PushNotificationBanner"
    ));
    ({ AvisosDoAparelhoDaCliente: Cartao } = await import(
      "@/components/pwa/AvisosDoAparelhoDaCliente"
    ));

    host = document.createElement("div");
    document.body.appendChild(host);
    raiz = createRoot(host);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    host.remove();
    Reflect.deleteProperty(navigator, "serviceWorker");
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  async function passar(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  function botao(texto: string): HTMLButtonElement | undefined {
    return Array.from(host.querySelectorAll("button")).find((b) =>
      (b.textContent ?? "").includes(texto),
    );
  }

  async function montar(extra?: ReactElement) {
    function Sonda() {
      const estado = usePush();
      useEffect(() => {
        atual = estado;
      });
      return null;
    }
    await act(async () => {
      raiz.render(
        <>
          <Sonda />
          {extra}
        </>,
      );
    });
    // Dois flushes de 0 ms garantem sonda + efeito de religar assentados.
    await passar(0);
    await passar(0);
  }

  async function dispararFocusEContarLeitura(): Promise<boolean> {
    const antes = getSubscription.mock.calls.length;
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await passar(0);
    return getSubscription.mock.calls.length > antes;
  }

  it("PushNotificationBanner: janela de permissão não entra no prazo curto; subscribe pendurado libera botão, semáforo e desfaz inscrição tardia", async () => {
    permissaoAtual = "default";
    let responderPermissao!: (p: NotificationPermission) => void;
    requestPermission.mockImplementation(
      () =>
        new Promise<NotificationPermission>((resolve) => {
          responderPermissao = (p) => {
            permissaoAtual = p;
            resolve(p);
          };
        }),
    );

    let resolverSubscribeTardio!: (sub: PushSubscription) => void;
    pushSubscribe.mockReturnValue(
      new Promise<PushSubscription>((resolve) => {
        resolverSubscribeTardio = resolve;
      }),
    );

    await montar(<Banner currentView="home" />);
    // Delay de 2,5 s para o convite surgir na tela.
    await passar(2600);
    expect(botao("Quero Receber!")).toBeDefined();

    await act(async () => {
      botao("Quero Receber!")!.click();
    });
    expect(botao("Ativando...")?.disabled).toBe(true);

    // 35 s com o balão do sistema aberto: NÃO estoura o prazo curto de 20 s.
    await passar(35_000);
    expect(botao("Ativando...")?.disabled).toBe(true);
    expect(toast.error).not.toHaveBeenCalled();

    // A pessoa escolhe Permitir; agora `pushManager.subscribe` entra no prazo de 20 s.
    await act(async () => {
      responderPermissao("granted");
    });
    await passar(0);
    expect(pushSubscribe).toHaveBeenCalledTimes(1);

    await passar(PRAZO_REDE_MS - 1);
    expect(botao("Ativando...")?.disabled).toBe(true);
    // Semáforo ainda segurado durante a tentativa.
    expect(await dispararFocusEContarLeitura()).toBe(false);

    await passar(1);
    expect(botao("Quero Receber!")?.disabled).toBe(false);
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringMatching(/sem resposta da rede/i),
    );
    // Semáforo global `mexendoNaInscricao` foi liberado: focus volta a reler.
    expect(await dispararFocusEContarLeitura()).toBe(true);

    // Inscrição que chega tarde no navegador (sem gravar no banco) é desfeita.
    const tardia = criarInscricao("https://push.example/tardia");
    await act(async () => {
      resolverSubscribeTardio(tardia);
    });
    await passar(0);
    expect(tardia.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("AvisosDoAparelhoDaCliente: ligar com subscribe pendurado libera botão, mostra alerta em português e solta semáforo", async () => {
    pushSubscribe.mockReturnValue(new Promise(() => {}));
    await montar(<Cartao />);

    await act(async () => {
      botao("Ligar avisos neste aparelho")!.click();
    });
    expect(botao("Ligando...")?.disabled).toBe(true);

    await passar(PRAZO_REDE_MS);
    expect(botao("Ligar avisos neste aparelho")?.disabled).toBe(false);
    expect(host.querySelector('[role="alert"]')?.textContent).toMatch(
      /sem resposta da rede/i,
    );
    expect(await dispararFocusEContarLeitura()).toBe(true);
  });

  it("AvisosDoAparelhoDaCliente: desligar com unsubscribe pendurado estoura em 20 s, solta botão e semáforo e avisa em português", async () => {
    const inscricao = criarInscricao("https://push.example/ativa");
    (inscricao.unsubscribe as ReturnType<typeof vi.fn>).mockReturnValue(
      new Promise(() => {}),
    );
    noNavegador = inscricao;
    await montar(<Cartao />);

    expect(botao("Desligar avisos neste aparelho")).toBeDefined();

    await act(async () => {
      botao("Desligar avisos neste aparelho")!.click();
    });
    expect(botao("Desligando...")?.disabled).toBe(true);

    await passar(PRAZO_REDE_MS - 1);
    expect(botao("Desligando...")?.disabled).toBe(true);
    expect(await dispararFocusEContarLeitura()).toBe(false);

    await passar(1);
    expect(botao("Desligar avisos neste aparelho")?.disabled).toBe(false);
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringMatching(/sem resposta da rede/i),
      expect.anything(),
    );
    expect(host.querySelector('[role="alert"]')?.textContent).toMatch(
      /não foi possível desligar/i,
    );
    expect(await dispararFocusEContarLeitura()).toBe(true);
  });

  it("religar silencioso com getUser pendurado estoura em 20 s, libera semáforo e marca falha recuperável sem toast", async () => {
    disco.set(CHAVE_MARCADOR, "1");
    getUser.mockReturnValue(new Promise(() => {}));

    await montar();

    expect(getUser).toHaveBeenCalledTimes(1);
    expect(await dispararFocusEContarLeitura()).toBe(false);

    await passar(PRAZO_REDE_MS - 1);
    expect(atual.religarFalhou).toBe(false);
    expect(await dispararFocusEContarLeitura()).toBe(false);

    await passar(1);
    expect(atual.religarFalhou).toBe(true);
    expect(toast.error).not.toHaveBeenCalled();
    expect(await dispararFocusEContarLeitura()).toBe(true);
  });

  it("religar silencioso com pushManager.subscribe pendurado estoura em 20 s, libera semáforo e marca falha recuperável sem toast", async () => {
    disco.set(CHAVE_MARCADOR, "1");
    pushSubscribe.mockReturnValue(new Promise(() => {}));

    await montar();

    expect(pushSubscribe).toHaveBeenCalledTimes(1);
    expect(await dispararFocusEContarLeitura()).toBe(false);

    await passar(PRAZO_REDE_MS);
    expect(atual.religarFalhou).toBe(true);
    expect(toast.error).not.toHaveBeenCalled();
    expect(await dispararFocusEContarLeitura()).toBe(true);
  });
});
