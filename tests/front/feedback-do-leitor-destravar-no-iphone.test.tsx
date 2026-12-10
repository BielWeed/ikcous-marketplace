// @vitest-environment jsdom
//
// Leitor de código de barras mudo no iPhone (Safari/PWA):
//  - No iOS Safari/PWA, `AudioContext` criado ou retomado fora de um toque do
//    usuário fica preso em `suspended` e o bip da câmera (assíncrono) sai mudo.
//  - Destravar o áudio no toque que abre o leitor (`destravarAudioDoLeitor`) ou
//    no primeiro toque na tela do leitor (`useLeitorDeCodigo` -> `destravar()`)
//    cria e destrava o `AudioContext` dentro do gesto e reaproveita a MESMA
//    instância no bip assíncrono seguinte.
//  - Android não muda (contexto já `running` não chama `resume()` à toa e
//    continua vibrando), e no iOS sem `navigator.vibrate` não há substituto.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  type OpcoesDoLeitorDeCodigo,
  useLeitorDeCodigo,
} from "@/hooks/useLeitorDeCodigo";
import {
  criarFeedbackDoLeitor,
  destravarAudioDoLeitor,
} from "@/lib/feedback-do-leitor";
import type { Decodificador, Leitura } from "@/lib/leitor/decodificador";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

interface AudioSimulado {
  state: "suspended" | "running" | "interrupted" | "closed";
  readonly criadoEmToque: boolean;
  readonly resume: ReturnType<typeof vi.fn>;
  readonly close: ReturnType<typeof vi.fn>;
  readonly createOscillator: ReturnType<typeof vi.fn>;
  readonly createBuffer: ReturnType<typeof vi.fn>;
  readonly createBufferSource: ReturnType<typeof vi.fn>;
  readonly bufferStart: ReturnType<typeof vi.fn>;
  readonly oscStart: ReturnType<typeof vi.fn>;
  readonly bipsAudiveis: number[];
}

function criarSimuladorDeAudioIos() {
  let emToque = false;
  const instancias: AudioSimulado[] = [];

  class AudioContextIos {
    state: "suspended" | "running" | "interrupted" | "closed" = "suspended";
    currentTime = 1;
    destination = { nome: "saida" };
    readonly criadoEmToque: boolean;
    readonly bipsAudiveis: number[] = [];
    readonly oscStart = vi.fn(() => {
      if (this.state === "running") {
        this.bipsAudiveis.push(this.bipsAudiveis.length + 1);
      }
    });
    readonly bufferStart = vi.fn();
    readonly resume = vi.fn(() => {
      // Simula a política real do iOS Safari: `resume()` só destrava quando
      // chamado sincronamente dentro de um toque do usuário.
      if (
        emToque &&
        (this.state === "suspended" || this.state === "interrupted")
      ) {
        this.state = "running";
      }
      return Promise.resolve();
    });
    readonly close = vi.fn(() => {
      this.state = "closed";
      return Promise.resolve();
    });
    readonly createBuffer = vi.fn(() => ({ length: 1 }));
    readonly createBufferSource = vi.fn(() => ({
      buffer: null as unknown,
      connect: vi.fn(),
      start: this.bufferStart,
    }));
    readonly createOscillator = vi.fn(() => ({
      type: "",
      frequency: { value: 0 },
      connect: vi.fn(),
      start: this.oscStart,
      stop: vi.fn(),
    }));
    readonly createGain = vi.fn(() => ({
      gain: { value: 0 },
      connect: vi.fn(),
    }));

    constructor() {
      this.criadoEmToque = emToque;
      instancias.push(this);
    }
  }

  return {
    AudioContextIos: AudioContextIos as unknown as typeof AudioContext,
    instancias,
    dentroDoToque<T>(fn: () => T): T {
      emToque = true;
      try {
        return fn();
      } finally {
        emToque = false;
      }
    },
  };
}

function SondaDoLeitor(props: { readonly opcoes: OpcoesDoLeitorDeCodigo }) {
  const { refDoVideo } = useLeitorDeCodigo(props.opcoes);
  return <video ref={refDoVideo} muted playsInline autoPlay />;
}

describe("feedback do leitor no iPhone: destravamento de áudio no toque", () => {
  let raiz: Root | null = null;
  let host: HTMLDivElement | null = null;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    if (raiz) {
      act(() => raiz?.unmount());
      raiz = null;
    }
    host?.remove();
    host = null;
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("destravar() no toque cria e libera o AudioContext; confirmar() assíncrono reaproveita a mesma instância e apita", () => {
    const sim = criarSimuladorDeAudioIos();
    const feedback = criarFeedbackDoLeitor({
      vibracao: false,
      criarContexto: () => new sim.AudioContextIos(),
    });

    sim.dentroDoToque(() => {
      feedback.destravar?.();
    });

    expect(sim.instancias).toHaveLength(1);
    const ctx = sim.instancias[0];
    expect(ctx.criadoEmToque).toBe(true);
    expect(ctx.state).toBe("running");
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    expect(ctx.bufferStart).toHaveBeenCalledTimes(1);
    // Destravar não dispara bip audível.
    expect(ctx.createOscillator).not.toHaveBeenCalled();

    // Leitura posterior da câmera (fora de toque): reaproveita o MESMO contexto.
    feedback.confirmar();
    expect(sim.instancias).toHaveLength(1);
    expect(ctx.bipsAudiveis).toEqual([1]);

    feedback.encerrar();
    expect(ctx.close).toHaveBeenCalledTimes(1);
  });

  it("destravarAudioDoLeitor() no toque que abre o leitor é adotado pelo criarFeedbackDoLeitor() montado depois", () => {
    const sim = criarSimuladorDeAudioIos();
    vi.stubGlobal("AudioContext", sim.AudioContextIos);

    // Ex.: botão "Ler com a câmera" tocado ANTES do chunk sob demanda montar.
    sim.dentroDoToque(() => {
      destravarAudioDoLeitor();
    });

    expect(sim.instancias).toHaveLength(1);
    const ctx = sim.instancias[0];
    expect(ctx.criadoEmToque).toBe(true);
    expect(ctx.state).toBe("running");

    // Leitor monta depois (assíncrono) e adota o mesmo AudioContext já destravado.
    const feedback = criarFeedbackDoLeitor({ vibracao: false });
    feedback.confirmar();

    expect(sim.instancias).toHaveLength(1);
    expect(ctx.bipsAudiveis).toEqual([1]);

    feedback.encerrar();
    expect(ctx.close).toHaveBeenCalledTimes(1);
  });

  it("destravarAudioDoLeitor() com leitor já montado (ex.: aba Câmera do PDV) destrava a instância viva e retoma estado interrupted", () => {
    const sim = criarSimuladorDeAudioIos();
    vi.stubGlobal("AudioContext", sim.AudioContextIos);

    const feedback = criarFeedbackDoLeitor({ vibracao: false });
    sim.dentroDoToque(() => {
      destravarAudioDoLeitor();
    });

    expect(sim.instancias).toHaveLength(1);
    const ctx = sim.instancias[0];
    expect(ctx.state).toBe("running");

    // iOS pode colocar o AudioContext em "interrupted" após câmera/segundo plano.
    ctx.state = "interrupted";
    sim.dentroDoToque(() => {
      destravarAudioDoLeitor();
    });

    expect(sim.instancias).toHaveLength(1);
    expect(ctx.state).toBe("running");

    feedback.confirmar();
    expect(ctx.bipsAudiveis).toEqual([1]);
    feedback.encerrar();
  });

  it("useLeitorDeCodigo: primeiro toque na tela do leitor destrava o áudio antes do bip assíncrono da câmera", async () => {
    vi.useFakeTimers({
      toFake: [
        "Date",
        "setTimeout",
        "clearTimeout",
        "requestAnimationFrame",
        "cancelAnimationFrame",
      ],
    });
    const sim = criarSimuladorDeAudioIos();
    vi.stubGlobal("AudioContext", sim.AudioContextIos);
    // Sem navigator.vibrate (iOS): não deve lançar nem inventar substituto.
    vi.stubGlobal("navigator", { userAgent: "iPhone" });

    Object.defineProperty(HTMLMediaElement.prototype, "srcObject", {
      configurable: true,
      writable: true,
      value: null,
    });
    Object.defineProperty(HTMLMediaElement.prototype, "play", {
      configurable: true,
      writable: true,
      value: () => Promise.resolve(),
    });
    Object.defineProperty(HTMLMediaElement.prototype, "readyState", {
      configurable: true,
      get: () => 4,
    });

    const track = {
      readyState: "live",
      stop: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    const stream = { getTracks: () => [track] } as unknown as MediaStream;
    let deveDetectar = false;
    const leitura: Leitura = { codigo: "7891000315507", formato: "ean_13" };
    const decodificador: Decodificador = {
      motor: "nativo",
      entrada: "video",
      formatos: ["ean_13"],
      detectar: vi.fn(async () => (deveDetectar ? [leitura] : [])),
      encerrar: vi.fn(),
    };
    const aoLer = vi.fn();

    host = document.createElement("div");
    document.body.appendChild(host);
    raiz = createRoot(host);

    await act(async () => {
      raiz?.render(
        <SondaDoLeitor
          opcoes={{
            ativo: true,
            aoLer,
            intervaloMs: 50,
            midia: { getUserMedia: vi.fn(async () => stream) },
            criarDecodificador: vi.fn(async () => decodificador),
          }}
        />,
      );
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    // Antes de qualquer toque, o AudioContext ainda não nasceu fora de gesto.
    expect(sim.instancias).toHaveLength(0);

    // Primeiro toque na tela do leitor (iPhone): destrava o áudio dentro do gesto.
    sim.dentroDoToque(() => {
      document.body.dispatchEvent(new Event("touchend", { bubbles: true }));
    });

    expect(sim.instancias).toHaveLength(1);
    expect(sim.instancias[0].criadoEmToque).toBe(true);
    expect(sim.instancias[0].state).toBe("running");

    // Agora a câmera decodifica assincronamente fora de qualquer toque: o bip sai.
    deveDetectar = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    expect(aoLer).toHaveBeenCalledWith(leitura);
    expect(sim.instancias).toHaveLength(1);
    expect(sim.instancias[0].bipsAudiveis).toEqual([1]);
  });

  it("Android: contexto já running não chama resume() e vibração continua normal", () => {
    const vibrate = vi.fn();
    vi.stubGlobal("navigator", { vibrate });
    const resume = vi.fn(() => Promise.resolve());
    const oscStart = vi.fn();
    const ctx = {
      state: "running",
      currentTime: 2,
      destination: {},
      resume,
      close: vi.fn(),
      createOscillator: vi.fn(() => ({
        type: "",
        frequency: { value: 0 },
        connect: vi.fn(),
        start: oscStart,
        stop: vi.fn(),
      })),
      createGain: vi.fn(() => ({ gain: { value: 0 }, connect: vi.fn() })),
    } as unknown as AudioContext;

    const feedback = criarFeedbackDoLeitor({ criarContexto: () => ctx });
    feedback.destravar?.();
    feedback.confirmar();

    expect(resume).not.toHaveBeenCalled();
    expect(oscStart).toHaveBeenCalledTimes(1);
    expect(vibrate).toHaveBeenCalledWith(10);
    feedback.encerrar();
  });
});
