import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @vitest-environment jsdom
//
// O arquivo principal do app (o script de módulo do index.html) não baixou,
// ou nem chegou a ligar o app: antes, a pessoa via uma página branca com uma
// rodinha girando para sempre, sem aviso e sem botão (o app instalado no
// iPhone nem tem botão de recarregar). Os tratadores de erro do app moram
// DENTRO desse arquivo principal, então não existem nesse momento: quem
// avisa é o `public/silent-guardian.js`, que é estático e já está na página.
//
// O teste roda o ARQUIVO REAL (lido como texto e executado), sem mock, e
// afirma o efeito na tela: frase em português + botão "Tentar de novo" que
// recarrega, no lugar da rodinha.
import guardianFonte from "../../public/silent-guardian.js?raw";

const FRASE =
  "Não conseguimos abrir o app. Confira a internet e tente de novo.";

type Registro = {
  alvo: EventTarget;
  args: Parameters<EventTarget["addEventListener"]>;
};
let registrados: Registro[] = [];
const globaisAntes = new Set<string>();

function montarPaginaDoApp() {
  document.documentElement.className = "";
  document.body.innerHTML =
    '<div id="silent-guardian-loader"><div id="guardian-progress-fill"></div>' +
    '<div id="guardian-progress-pct">0%</div></div>' +
    '<div id="root"><div class="loading-spinner"></div></div>' +
    '<script type="module" src="/assets/index-abc123.js"></script>';
}

/** Executa o silent-guardian.js de verdade e guarda o que ele registrou. */
function rodarGuardian() {
  const doc = document.addEventListener.bind(document);
  const win = globalThis.addEventListener.bind(globalThis);
  vi.spyOn(document, "addEventListener").mockImplementation(
    (...args: Parameters<Document["addEventListener"]>) => {
      registrados.push({ alvo: document, args });
      return doc(...args);
    },
  );
  vi.spyOn(globalThis, "addEventListener").mockImplementation(
    (...args: Parameters<Window["addEventListener"]>) => {
      registrados.push({ alvo: globalThis, args });
      return win(...args);
    },
  );
  new Function(guardianFonte)();
}

function falharScriptPrincipal() {
  const script = document.querySelector('script[type="module"]');
  expect(script).not.toBeNull();
  script?.dispatchEvent(new Event("error"));
}

function botaoTentarDeNovo(): HTMLButtonElement | null {
  return (
    (Array.from(document.querySelectorAll("#root button")).find(
      (b) => b.textContent?.trim() === "Tentar de novo",
    ) as HTMLButtonElement | undefined) ?? null
  );
}

describe("silent-guardian.js — app que não abre mostra aviso e botão em vez da rodinha", () => {
  let recarregar: ReturnType<typeof vi.fn>;
  let swDescritorOriginal: PropertyDescriptor | undefined;

  function instalarServiceWorker(valor: unknown) {
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      writable: true,
      value: valor,
    });
  }

  beforeEach(() => {
    vi.useFakeTimers();
    registrados = [];
    globaisAntes.clear();
    swDescritorOriginal = Object.getOwnPropertyDescriptor(
      navigator,
      "serviceWorker",
    );
    for (const chave of [
      "removeSilentGuardianLoader",
      "guardianProgressInterval",
    ]) {
      if (chave in globalThis) globaisAntes.add(chave);
    }
    sessionStorage.clear();
    montarPaginaDoApp();
    recarregar = vi.fn();
    vi.stubGlobal("location", { ...globalThis.location, reload: recarregar });
  });

  afterEach(() => {
    for (const { alvo, args } of registrados) {
      alvo.removeEventListener(
        ...(args as [string, EventListenerOrEventListenerObject, boolean?]),
      );
    }
    if (swDescritorOriginal) {
      Object.defineProperty(navigator, "serviceWorker", swDescritorOriginal);
    } else {
      Reflect.deleteProperty(navigator, "serviceWorker");
    }
    vi.restoreAllMocks();
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(globalThis, "removeSilentGuardianLoader");
    document.body.innerHTML = "";
  });

  it("o script principal falhou ao baixar: aviso e botão aparecem NA HORA, sem esperar os 20 s", () => {
    rodarGuardian();
    falharScriptPrincipal();

    const root = document.getElementById("root") as HTMLElement;
    expect(root.textContent).toContain(FRASE);
    expect(root.querySelector(".loading-spinner")).toBeNull();
    // O splash cobre a tela inteira: se ficasse, esconderia o aviso.
    expect(document.getElementById("silent-guardian-loader")).toBeNull();
    expect(botaoTentarDeNovo()).not.toBeNull();
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
  });

  it.each([
    ["acesso", "erro"],
    ["acesso", "prazo"],
    ["getItem", "erro"],
    ["getItem", "prazo"],
  ])(
    "sessionStorage bloqueado no %s: recuperação por %s segue funcionando",
    (bloqueio, canal) => {
      const recusar = () => {
        throw new DOMException("The operation is insecure.", "SecurityError");
      };
      if (bloqueio === "acesso") {
        vi.spyOn(globalThis, "sessionStorage", "get").mockImplementation(
          recusar,
        );
      } else {
        vi.stubGlobal("sessionStorage", { getItem: recusar });
      }

      expect(() => rodarGuardian()).not.toThrow();
      expect(document.documentElement.classList.contains("splash-shown")).toBe(
        false,
      );
      if (canal === "erro") falharScriptPrincipal();
      else vi.advanceTimersByTime(20_000);

      expect(document.getElementById("root")?.textContent).toContain(FRASE);
      expect(document.getElementById("silent-guardian-loader")).toBeNull();
      expect(botaoTentarDeNovo()).not.toBeNull();
      botaoTentarDeNovo()?.click();
      expect(recarregar).toHaveBeenCalledTimes(1);
    },
  );

  it("sem JavaScript, o HTML explica como abrir a loja dentro do splash, sem código inline", () => {
    const html = readFileSync(
      path.resolve(import.meta.dirname, "../../index.html"),
      "utf8",
    );
    const pagina = new DOMParser().parseFromString(html, "text/html");
    const aviso = pagina.querySelector("#silent-guardian-loader noscript");
    expect(aviso?.textContent).toContain(
      "Para usar a loja, ative o JavaScript do navegador.",
    );
    expect(aviso?.querySelector("script, style, [style]")).toBeNull();
    expect(aviso?.innerHTML).not.toMatch(/\son[a-z]+=/i);
  });

  it("o botão Tentar de novo recarrega a página", () => {
    rodarGuardian();
    falharScriptPrincipal();
    expect(recarregar).not.toHaveBeenCalled();

    botaoTentarDeNovo()?.click();

    expect(recarregar).toHaveBeenCalledTimes(1);
  });

  it("o app nunca ligou (nem erro de rede): aos 20 s o aviso também aparece", () => {
    rodarGuardian();
    vi.advanceTimersByTime(19_000);
    expect(document.getElementById("root")?.textContent ?? "").not.toContain(
      FRASE,
    );

    vi.advanceTimersByTime(2_000);

    expect(document.getElementById("root")?.textContent).toContain(FRASE);
    expect(document.querySelector("#root .loading-spinner")).toBeNull();
    expect(botaoTentarDeNovo()).not.toBeNull();
  });

  it("erro de rede E prazo estourado juntos: um aviso só, um botão só", () => {
    rodarGuardian();
    falharScriptPrincipal();
    vi.advanceTimersByTime(25_000);

    expect(document.querySelectorAll('#root [role="alert"]')).toHaveLength(1);
    expect(document.querySelectorAll("#root button")).toHaveLength(1);
  });

  it("app ligado (main.tsx definiu removeSilentGuardianLoader): NADA muda, nem aos 20 s nem com erro de script", () => {
    (globalThis as Record<string, unknown>).removeSilentGuardianLoader =
      () => {};
    rodarGuardian();

    falharScriptPrincipal();
    vi.advanceTimersByTime(25_000);

    const root = document.getElementById("root") as HTMLElement;
    expect(root.textContent).not.toContain(FRASE);
    expect(botaoTentarDeNovo()).toBeNull();
    // A rodinha segue como antes: quem a troca é o React, não o guardian.
    expect(root.querySelector(".loading-spinner")).not.toBeNull();
  });

  it("o React já pintou algo em #root (ex.: a tela de manutenção da ficha inválida): o aviso não pisa nisso", () => {
    const root = document.getElementById("root") as HTMLElement;
    root.innerHTML = "<h1>Loja em manutenção</h1>";
    rodarGuardian();

    vi.advanceTimersByTime(25_000);

    expect(root.innerHTML).toBe("<h1>Loja em manutenção</h1>");
  });

  it("falha de OUTRO script que não é o de módulo do app não derruba a tela", () => {
    rodarGuardian();
    const outro = document.createElement("script");
    outro.src = "https://sdk.mercadopago.com/js/v2";
    document.body.appendChild(outro);

    outro.dispatchEvent(new Event("error"));

    expect(document.getElementById("root")?.textContent ?? "").not.toContain(
      FRASE,
    );
    expect(document.querySelector("#root .loading-spinner")).not.toBeNull();
  });

  it("o aviso é montado por texto, nunca por HTML (sem innerHTML nem atributo de evento)", () => {
    rodarGuardian();
    falharScriptPrincipal();

    const html = document.getElementById("root")?.innerHTML ?? "";
    expect(html).not.toMatch(/\son[a-z]+=/i);
    expect(html).not.toContain("<script");
    expect(guardianFonte).not.toContain("innerHTML");
  });

  it("o splash de quem abre normalmente não muda: splash_shown segue escondendo o loader pela classe do <html>, e o loader fica no DOM", () => {
    sessionStorage.setItem("splash_shown", "true");
    rodarGuardian();

    expect(document.documentElement.classList.contains("splash-shown")).toBe(
      true,
    );
    expect(document.getElementById("silent-guardian-loader")).not.toBeNull();
  });

  it("mostrarFalhaDeArranque dispara getRegistration().then(reg => reg.update()) passivamente sem recarregar sozinho", async () => {
    const update = vi.fn().mockResolvedValue(undefined);
    const getRegistration = vi.fn().mockResolvedValue({ update });
    instalarServiceWorker({ getRegistration });

    rodarGuardian();
    falharScriptPrincipal();
    await Promise.resolve();
    await Promise.resolve();

    expect(getRegistration).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
    expect(recarregar).not.toHaveBeenCalled();
  });

  it.each([
    ["sem serviceWorker", () => instalarServiceWorker(undefined)],
    [
      "getter de serviceWorker lança SecurityError",
      () => {
        Object.defineProperty(navigator, "serviceWorker", {
          configurable: true,
          get() {
            throw new DOMException("Blocked", "SecurityError");
          },
        });
      },
    ],
    [
      "getRegistration rejeita",
      () =>
        instalarServiceWorker({
          getRegistration: vi.fn().mockRejectedValue(new Error("sw offline")),
        }),
    ],
    [
      "reg.update rejeita",
      () =>
        instalarServiceWorker({
          getRegistration: vi.fn().mockResolvedValue({
            update: vi.fn().mockRejectedValue(new Error("update falhou")),
          }),
        }),
    ],
  ])(
    "atualização passiva na falha de arranque é best-effort (%s): aviso aparece sem erro e botão segue recarregando",
    async (_cenario, preparar) => {
      preparar();
      rodarGuardian();

      expect(() => falharScriptPrincipal()).not.toThrow();
      await Promise.resolve();
      await Promise.resolve();

      expect(document.getElementById("root")?.textContent).toContain(FRASE);
      expect(botaoTentarDeNovo()).not.toBeNull();
      expect(recarregar).not.toHaveBeenCalled();

      botaoTentarDeNovo()?.click();
      await Promise.resolve();
      await Promise.resolve();

      expect(recarregar).toHaveBeenCalledTimes(1);
    },
  );

  it("app ligado: erro de script e prazo de 20 s não disparam getRegistration() nem update()", async () => {
    const update = vi.fn().mockResolvedValue(undefined);
    const getRegistration = vi.fn().mockResolvedValue({ update });
    instalarServiceWorker({ getRegistration });
    (globalThis as Record<string, unknown>).removeSilentGuardianLoader =
      () => {};

    rodarGuardian();
    falharScriptPrincipal();
    vi.advanceTimersByTime(25_000);
    await Promise.resolve();

    expect(getRegistration).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("clique com reg.waiting envia SKIP_WAITING e recarrega exatamente 1 vez no controllerchange", async () => {
    const eventos = new EventTarget();
    const postMessage = vi.fn();
    const addEventListener = vi.fn(
      (
        tipo: string,
        ouvinte: EventListenerOrEventListenerObject,
        opcoes?: boolean | AddEventListenerOptions,
      ) => eventos.addEventListener(tipo, ouvinte, opcoes),
    );
    const removeEventListener = vi.fn(
      (
        tipo: string,
        ouvinte: EventListenerOrEventListenerObject,
        opcoes?: boolean | EventListenerOptions,
      ) => eventos.removeEventListener(tipo, ouvinte, opcoes),
    );
    const getRegistration = vi.fn().mockResolvedValue({
      update: vi.fn().mockResolvedValue(undefined),
      waiting: { postMessage },
    });
    instalarServiceWorker({
      getRegistration,
      addEventListener,
      removeEventListener,
    });

    rodarGuardian();
    falharScriptPrincipal();
    await Promise.resolve();
    await Promise.resolve();

    botaoTentarDeNovo()?.click();
    await Promise.resolve();
    await Promise.resolve();

    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
    expect(addEventListener).toHaveBeenCalledWith(
      "controllerchange",
      expect.any(Function),
      { once: true },
    );
    expect(recarregar).not.toHaveBeenCalled();

    eventos.dispatchEvent(new Event("controllerchange"));
    expect(recarregar).toHaveBeenCalledTimes(1);

    // Timeout posterior e segundo controllerchange não recarregam novamente.
    vi.advanceTimersByTime(5_000);
    eventos.dispatchEvent(new Event("controllerchange"));
    expect(recarregar).toHaveBeenCalledTimes(1);
  });

  it("clique com reg.waiting usa fallback de ~1200 ms quando controllerchange não chega (e não recarrega 2x se chegar depois)", async () => {
    const eventos = new EventTarget();
    const postMessage = vi.fn();
    const removeEventListener = vi.fn(
      (tipo: string, ouvinte: EventListenerOrEventListenerObject) =>
        eventos.removeEventListener(tipo, ouvinte),
    );
    instalarServiceWorker({
      getRegistration: vi.fn().mockResolvedValue({
        update: vi.fn().mockResolvedValue(undefined),
        waiting: { postMessage },
      }),
      addEventListener: (
        tipo: string,
        ouvinte: EventListenerOrEventListenerObject,
        opcoes?: boolean | AddEventListenerOptions,
      ) => eventos.addEventListener(tipo, ouvinte, opcoes),
      removeEventListener,
    });

    rodarGuardian();
    falharScriptPrincipal();
    await Promise.resolve();
    await Promise.resolve();

    botaoTentarDeNovo()?.click();
    await Promise.resolve();
    await Promise.resolve();

    expect(postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
    vi.advanceTimersByTime(1_199);
    expect(recarregar).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(recarregar).toHaveBeenCalledTimes(1);
    expect(removeEventListener).toHaveBeenCalledWith(
      "controllerchange",
      expect.any(Function),
    );

    // controllerchange tardio não dispara segundo reload.
    eventos.dispatchEvent(new Event("controllerchange"));
    expect(recarregar).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      "sem waiting",
      () => ({
        getRegistration: vi.fn().mockResolvedValue({
          update: vi.fn().mockResolvedValue(undefined),
          waiting: null,
        }),
      }),
    ],
    [
      "registro undefined",
      () => ({
        getRegistration: vi.fn().mockResolvedValue(undefined),
      }),
    ],
    [
      "postMessage lança erro síncrono",
      () => ({
        getRegistration: vi.fn().mockResolvedValue({
          update: vi.fn().mockResolvedValue(undefined),
          waiting: {
            postMessage: vi.fn(() => {
              throw new Error("worker morto");
            }),
          },
        }),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    ],
  ])(
    "clique com SW (%s) recarrega imediatamente 1 vez sem esperar 1200 ms",
    async (_cenario, criarSw) => {
      instalarServiceWorker(criarSw());
      rodarGuardian();
      falharScriptPrincipal();
      await Promise.resolve();
      await Promise.resolve();

      botaoTentarDeNovo()?.click();
      await Promise.resolve();
      await Promise.resolve();

      expect(recarregar).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(5_000);
      expect(recarregar).toHaveBeenCalledTimes(1);
    },
  );

  it("cliques duplos rápidos durante a espera de SKIP_WAITING disparam 1 postMessage e 1 reload", async () => {
    const eventos = new EventTarget();
    const postMessage = vi.fn();
    let resolverReg!: (valor: unknown) => void;
    const promessaClique = new Promise((resolve) => {
      resolverReg = resolve;
    });
    const getRegistration = vi
      .fn()
      // 1ª chamada: atualização passiva em mostrarFalhaDeArranque
      .mockResolvedValueOnce({ update: vi.fn().mockResolvedValue(undefined) })
      // 2ª chamada: clique no botão (pendente enquanto a pessoa clica várias vezes)
      .mockReturnValueOnce(promessaClique);

    instalarServiceWorker({
      getRegistration,
      addEventListener: (
        tipo: string,
        ouvinte: EventListenerOrEventListenerObject,
        opcoes?: boolean | AddEventListenerOptions,
      ) => eventos.addEventListener(tipo, ouvinte, opcoes),
      removeEventListener: (
        tipo: string,
        ouvinte: EventListenerOrEventListenerObject,
      ) => eventos.removeEventListener(tipo, ouvinte),
    });

    rodarGuardian();
    falharScriptPrincipal();
    await Promise.resolve();
    await Promise.resolve();

    const botao = botaoTentarDeNovo();
    botao?.click();
    botao?.click();
    botao?.click();

    resolverReg({ waiting: { postMessage } });
    await Promise.resolve();
    await Promise.resolve();

    // Mais cliques enquanto aguarda controllerchange.
    botao?.click();
    botao?.click();

    expect(getRegistration).toHaveBeenCalledTimes(2);
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(recarregar).not.toHaveBeenCalled();

    eventos.dispatchEvent(new Event("controllerchange"));
    vi.advanceTimersByTime(5_000);
    expect(recarregar).toHaveBeenCalledTimes(1);
  });

  it("getRegistration() pendente para sempre + clique (e cliques extras) recarrega após 1200 ms exatamente 1 vez", () => {
    const getRegistration = vi.fn(() => new Promise(() => {}));
    instalarServiceWorker({ getRegistration });

    rodarGuardian();
    falharScriptPrincipal();

    const botao = botaoTentarDeNovo();
    botao?.click();
    botao?.click();
    botao?.click();

    // 1 chamada na atualização passiva + 1 chamada no primeiro clique.
    expect(getRegistration).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1_199);
    expect(recarregar).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(recarregar).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(5_000);
    expect(recarregar).toHaveBeenCalledTimes(1);
  });

  it("getRegistration() que resolve COM waiting depois do prazo de 1200 ms não envia SKIP_WAITING nem recarrega 2x", async () => {
    const postMessage = vi.fn();
    const addEventListener = vi.fn();
    let resolverClique!: (valor: unknown) => void;
    const promessaClique = new Promise((resolve) => {
      resolverClique = resolve;
    });
    const getRegistration = vi
      .fn()
      .mockResolvedValueOnce({ update: vi.fn().mockResolvedValue(undefined) })
      .mockReturnValueOnce(promessaClique);

    instalarServiceWorker({
      getRegistration,
      addEventListener,
      removeEventListener: vi.fn(),
    });

    rodarGuardian();
    falharScriptPrincipal();
    await Promise.resolve();
    await Promise.resolve();

    botaoTentarDeNovo()?.click();
    vi.advanceTimersByTime(1_200);
    expect(recarregar).toHaveBeenCalledTimes(1);

    // O registro chega tarde, depois que o fallback já recarregou.
    resolverClique({ waiting: { postMessage } });
    await Promise.resolve();
    await Promise.resolve();

    expect(postMessage).not.toHaveBeenCalled();
    expect(addEventListener).not.toHaveBeenCalled();
    expect(recarregar).toHaveBeenCalledTimes(1);
  });
});
