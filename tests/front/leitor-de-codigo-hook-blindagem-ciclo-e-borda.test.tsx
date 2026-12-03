// @vitest-environment jsdom
//
// Cobre as corridas assíncronas, exceções em `passo()`, retorno do segundo
// plano (tracks vivas e encerradas), normalização na pistola USB e polimentos
// de ciclo de vida de `useLeitorDeCodigo` (Território 4 — Lote 2 do Trem 14).
import type { OpcoesDoLeitorDeCodigo } from "@/hooks/useLeitorDeCodigo";
import { useLeitorDeCodigo } from "@/hooks/useLeitorDeCodigo";
import type { Decodificador, Leitura } from "@/lib/leitor/decodificador";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function Sonda(props: {
  readonly opcoes: OpcoesDoLeitorDeCodigo;
  readonly semVideo?: boolean;
}) {
  const {
    estado,
    motor,
    erro,
    ultimaLeitura,
    refDoVideo,
    tentarDeNovo,
    lerCodigoDigitado,
  } = useLeitorDeCodigo(props.opcoes);
  return (
    <div>
      {!props.semVideo && <video ref={refDoVideo} muted playsInline autoPlay />}
      <span data-testid="estado">{estado}</span>
      <span data-testid="motor">{motor ?? ""}</span>
      <span data-testid="erro-origem">{erro?.origem ?? ""}</span>
      <span data-testid="ultima-leitura">{ultimaLeitura?.codigo ?? ""}</span>
      <button
        type="button"
        data-testid="tentar-de-novo"
        onClick={() => tentarDeNovo()}
      >
        tentar de novo
      </button>
      <button
        type="button"
        data-testid="ler-digitado"
        onClick={() => lerCodigoDigitado("0012345")}
      >
        ler digitado
      </button>
    </div>
  );
}

interface TrackControlada {
  readyState: MediaStreamTrackState;
  readonly stop: ReturnType<typeof vi.fn>;
  readonly addEventListener: ReturnType<typeof vi.fn>;
  readonly removeEventListener: ReturnType<typeof vi.fn>;
  encerrar(): void;
}

function criarStreamControlado() {
  const listeners = new Set<() => void>();
  const track: TrackControlada = {
    readyState: "live",
    stop: vi.fn(() => {
      track.readyState = "ended";
    }),
    addEventListener: vi.fn((tipo: string, fn: () => void) => {
      if (tipo === "ended") listeners.add(fn);
    }),
    removeEventListener: vi.fn((tipo: string, fn: () => void) => {
      if (tipo === "ended") listeners.delete(fn);
    }),
    encerrar() {
      track.readyState = "ended";
      for (const fn of [...listeners]) fn();
    },
  };
  const stream = {
    getTracks: () => [track],
  } as unknown as MediaStream;
  return { stream, track, listeners };
}

function criarDecodificadorDuble(
  opcoesParciais: Partial<Decodificador> & { motor: "nativo" | "zxing" },
): Decodificador {
  return {
    entrada: "video",
    formatos: ["ean_13"],
    detectar: vi.fn(async () => []),
    encerrar: vi.fn(),
    ...opcoesParciais,
  } as Decodificador;
}

function adiado<T>() {
  let resolver!: (valor: T) => void;
  let rejeitar!: (erro: unknown) => void;
  const promessa = new Promise<T>((res, rej) => {
    resolver = res;
    rejeitar = rej;
  });
  return { promessa, resolver, rejeitar };
}

describe("useLeitorDeCodigo — blindagem do ciclo da câmera e bordas", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let descritorHiddenOriginal: PropertyDescriptor | undefined;
  let escondido: boolean;

  beforeEach(() => {
    vi.useFakeTimers({
      toFake: [
        "Date",
        "setTimeout",
        "clearTimeout",
        "requestAnimationFrame",
        "cancelAnimationFrame",
      ],
    });

    descritorHiddenOriginal = Object.getOwnPropertyDescriptor(
      document,
      "hidden",
    );
    escondido = false;
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => escondido,
    });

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

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    if (descritorHiddenOriginal) {
      Object.defineProperty(document, "hidden", descritorHiddenOriginal);
    }
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function texto(testId: string): string {
    return (document.querySelector(`[data-testid="${testId}"]`) as HTMLElement)
      .textContent as string;
  }

  function clicar(testId: string) {
    (
      document.querySelector(`[data-testid="${testId}"]`) as HTMLButtonElement
    ).click();
  }

  function videoEl(): HTMLVideoElement {
    return document.querySelector("video") as HTMLVideoElement;
  }

  async function montar(opcoes: OpcoesDoLeitorDeCodigo, semVideo = false) {
    await act(async () => {
      raiz.render(<Sonda opcoes={opcoes} semVideo={semVideo} />);
    });
  }

  async function avancar(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  async function fluirPromessas() {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  it("1A. corrida em video.play(): resolução tardia da sessão #1 não limpa srcObject nem estado da sessão #2", async () => {
    const s1 = criarStreamControlado();
    const s2 = criarStreamControlado();
    const play1 = adiado<void>();
    let chamadasPlay = 0;

    Object.defineProperty(HTMLMediaElement.prototype, "play", {
      configurable: true,
      writable: true,
      value: vi.fn(() => {
        chamadasPlay += 1;
        return chamadasPlay === 1 ? play1.promessa : Promise.resolve();
      }),
    });

    const getUserMedia = vi
      .fn()
      .mockResolvedValueOnce(s1.stream)
      .mockResolvedValueOnce(s2.stream);
    const dec2 = criarDecodificadorDuble({ motor: "nativo", entrada: "video" });
    const criarDecodificador = vi.fn(async () => dec2);

    await montar({
      ativo: true,
      aoLer: vi.fn(),
      midia: { getUserMedia },
      criarDecodificador,
    });
    await fluirPromessas();
    expect(texto("estado")).toBe("preparando");

    // Sessão #2 inicia enquanto play1 ainda está pendente.
    act(() => {
      clicar("tentar-de-novo");
    });
    await fluirPromessas();

    expect(s1.track.stop).toHaveBeenCalledTimes(1);
    expect(texto("estado")).toBe("lendo");
    expect(texto("motor")).toBe("nativo");
    expect(videoEl().srcObject).toBe(s2.stream);

    // Agora play1 da sessão #1 cancelada resolve!
    await act(async () => {
      play1.resolver();
      await Promise.resolve();
      await Promise.resolve();
    });

    // Não pode ter apagado srcObject, estado nem motor da sessão #2.
    expect(videoEl().srcObject).toBe(s2.stream);
    expect(texto("estado")).toBe("lendo");
    expect(texto("motor")).toBe("nativo");
    expect(s2.track.stop).not.toHaveBeenCalled();
  });

  it("1B. corrida em criarDecodificador(): resolução tardia da sessão #1 encerra dec1 sem apagar sessão #2", async () => {
    const s1 = criarStreamControlado();
    const s2 = criarStreamControlado();
    const criar1 = adiado<Decodificador>();
    const dec1 = criarDecodificadorDuble({ motor: "zxing", entrada: "video" });
    const dec2 = criarDecodificadorDuble({ motor: "nativo", entrada: "video" });

    const getUserMedia = vi
      .fn()
      .mockResolvedValueOnce(s1.stream)
      .mockResolvedValueOnce(s2.stream);
    const criarDecodificador = vi
      .fn()
      .mockReturnValueOnce(criar1.promessa)
      .mockResolvedValueOnce(dec2);

    await montar({
      ativo: true,
      aoLer: vi.fn(),
      midia: { getUserMedia },
      criarDecodificador,
    });
    await fluirPromessas();
    expect(texto("estado")).toBe("preparando");

    act(() => {
      clicar("tentar-de-novo");
    });
    await fluirPromessas();

    expect(texto("estado")).toBe("lendo");
    expect(texto("motor")).toBe("nativo");
    expect(videoEl().srcObject).toBe(s2.stream);

    // Agora o decodificador da sessão #1 antiga termina de carregar.
    await act(async () => {
      criar1.resolver(dec1);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(dec1.encerrar).toHaveBeenCalledTimes(1);
    expect(dec2.encerrar).not.toHaveBeenCalled();
    expect(videoEl().srcObject).toBe(s2.stream);
    expect(texto("estado")).toBe("lendo");
    expect(texto("motor")).toBe("nativo");
  });

  it("1C. pararTudo() não limpa video.srcObject se outro stream já assumiu o elemento", async () => {
    const s1 = criarStreamControlado();
    const sExterno = criarStreamControlado();
    const dec = criarDecodificadorDuble({ motor: "nativo", entrada: "video" });

    await montar({
      ativo: true,
      aoLer: vi.fn(),
      midia: { getUserMedia: vi.fn(async () => s1.stream) },
      criarDecodificador: vi.fn(async () => dec),
    });
    await fluirPromessas();
    expect(videoEl().srcObject).toBe(s1.stream);

    // Outro stream assume o mesmo elemento <video> antes do desmonte.
    videoEl().srcObject = sExterno.stream;

    await montar({
      ativo: false,
      aoLer: vi.fn(),
      midia: { getUserMedia: vi.fn(async () => s1.stream) },
      criarDecodificador: vi.fn(async () => dec),
    });

    expect(s1.track.stop).toHaveBeenCalledTimes(1);
    expect(videoEl().srcObject).toBe(sExterno.stream);
  });

  it("2A. modo 'unico' + leitura manual durante getUserMedia(): para o stream tardio, não cria decodificador e remove visibilitychange", async () => {
    const streamPendente = adiado<MediaStream>();
    const s1 = criarStreamControlado();
    const criarDecodificador = vi.fn(async () =>
      criarDecodificadorDuble({ motor: "nativo", entrada: "video" }),
    );
    const aoLer = vi.fn();
    const removeListenerSpy = vi.spyOn(document, "removeEventListener");

    await montar({
      ativo: true,
      modo: "unico",
      aoLer,
      midia: { getUserMedia: vi.fn(() => streamPendente.promessa) },
      criarDecodificador,
    });
    await fluirPromessas();
    expect(texto("estado")).toBe("preparando");

    // Leitura manual dispara modo "unico" enquanto getUserMedia ainda está no ar.
    act(() => {
      clicar("ler-digitado");
    });

    expect(aoLer).toHaveBeenCalledWith({
      codigo: "0012345",
      formato: "desconhecido",
      deTeclado: true,
    });
    expect(texto("estado")).toBe("ocioso");
    expect(removeListenerSpy).toHaveBeenCalledWith(
      "visibilitychange",
      expect.any(Function),
    );

    // Agora getUserMedia resolve tarde.
    await act(async () => {
      streamPendente.resolver(s1.stream);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(s1.track.stop).toHaveBeenCalledTimes(1);
    expect(criarDecodificador).not.toHaveBeenCalled();
    expect(videoEl().srcObject).toBeNull();
    expect(texto("estado")).toBe("ocioso");
  });

  it("2B. modo 'unico' + leitura USB durante criarDecodificador(): encerra decodificador tardio e mantém estado ocioso", async () => {
    const s1 = criarStreamControlado();
    const criarPendente = adiado<Decodificador>();
    const dec1 = criarDecodificadorDuble({ motor: "nativo", entrada: "video" });
    const aoLer = vi.fn();

    await montar({
      ativo: true,
      modo: "unico",
      aoLer,
      midia: { getUserMedia: vi.fn(async () => s1.stream) },
      criarDecodificador: vi.fn(() => criarPendente.promessa),
    });
    await fluirPromessas();
    expect(texto("estado")).toBe("preparando");

    // Pistola USB dispara leitura enquanto criarDecodificador ainda está pendente.
    act(() => {
      for (const key of [..."0012345", "Enter"]) {
        document.body.dispatchEvent(
          new KeyboardEvent("keydown", {
            key,
            bubbles: true,
            cancelable: true,
          }),
        );
      }
    });

    expect(aoLer).toHaveBeenCalledTimes(1);
    expect(s1.track.stop).toHaveBeenCalledTimes(1);
    expect(texto("estado")).toBe("ocioso");

    // Agora criarDecodificador resolve.
    await act(async () => {
      criarPendente.resolver(dec1);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(dec1.encerrar).toHaveBeenCalledTimes(1);
    expect(texto("estado")).toBe("ocioso");
    expect(texto("motor")).toBe("");
    await avancar(500);
    expect(dec1.detectar).not.toHaveBeenCalled();
  });

  it("2C. modo 'unico' + leitura manual durante video.play(): não cria decodificador e mantém estado ocioso", async () => {
    const s1 = criarStreamControlado();
    const playPendente = adiado<void>();
    Object.defineProperty(HTMLMediaElement.prototype, "play", {
      configurable: true,
      writable: true,
      value: vi.fn(() => playPendente.promessa),
    });
    const criarDecodificador = vi.fn(async () =>
      criarDecodificadorDuble({ motor: "nativo", entrada: "video" }),
    );
    const aoLer = vi.fn();

    await montar({
      ativo: true,
      modo: "unico",
      aoLer,
      midia: { getUserMedia: vi.fn(async () => s1.stream) },
      criarDecodificador,
    });
    await fluirPromessas();
    expect(texto("estado")).toBe("preparando");

    act(() => {
      clicar("ler-digitado");
    });

    expect(aoLer).toHaveBeenCalledTimes(1);
    expect(s1.track.stop).toHaveBeenCalledTimes(1);
    expect(videoEl().srcObject).toBeNull();
    expect(texto("estado")).toBe("ocioso");

    await act(async () => {
      playPendente.resolver();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(criarDecodificador).not.toHaveBeenCalled();
    expect(texto("estado")).toBe("ocioso");
  });

  it("3A. exceção transitória em drawImage/getImageData é tratada como quadro ruim sem matar o laço", async () => {
    const s1 = criarStreamControlado();
    const leitura: Leitura = { codigo: "7891000315507", formato: "ean_13" };
    const detectar = vi.fn(async () => [leitura]);
    const dec = criarDecodificadorDuble({
      motor: "zxing",
      entrada: "imageData",
      detectar,
    });
    const aoLer = vi.fn();
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    let tentativasDesenho = 0;
    const imagemValida = {
      data: new Uint8ClampedArray(4),
      width: 1,
      height: 1,
    } as unknown as ImageData;
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(() => {
        tentativasDesenho += 1;
        if (tentativasDesenho === 1) {
          throw new DOMException("quadro ainda trocando", "InvalidStateError");
        }
      }),
      getImageData: vi.fn(() => imagemValida),
    } as unknown as CanvasRenderingContext2D);

    await montar({
      ativo: true,
      aoLer,
      intervaloMs: 50,
      midia: { getUserMedia: vi.fn(async () => s1.stream) },
      criarDecodificador: vi.fn(async () => dec),
    });
    await fluirPromessas();
    await avancar(300);

    expect(tentativasDesenho).toBeGreaterThanOrEqual(2);
    expect(texto("estado")).toBe("lendo");
    expect(aoLer).toHaveBeenCalledWith(leitura);
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it("3B. aoLer que lança sincronamente em modo contínuo não mata o laço e lê o próximo código", async () => {
    const s1 = criarStreamControlado();
    let vez = 0;
    const detectar = vi.fn(async () => {
      vez += 1;
      return [
        { codigo: vez === 1 ? "1111" : "2222", formato: "ean_13" as const },
      ];
    });
    const dec = criarDecodificadorDuble({
      motor: "nativo",
      entrada: "video",
      detectar,
    });
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const aoLer = vi.fn((l: Leitura) => {
      if (l.codigo === "1111") throw new Error("falha transitória no callback");
    });

    await montar({
      ativo: true,
      modo: "continuo",
      aoLer,
      intervaloMs: 50,
      midia: { getUserMedia: vi.fn(async () => s1.stream) },
      criarDecodificador: vi.fn(async () => dec),
    });
    await fluirPromessas();
    await avancar(300);

    expect(texto("estado")).toBe("lendo");
    expect(aoLer).toHaveBeenCalledWith({ codigo: "1111", formato: "ean_13" });
    expect(aoLer).toHaveBeenCalledWith({ codigo: "2222", formato: "ean_13" });
    expect(warnSpy).toHaveBeenCalled();
  });

  it("3C. aoLer que lança sincronamente em modo 'unico' ainda para a câmera e encerra o laço", async () => {
    const s1 = criarStreamControlado();
    const detectar = vi.fn(async () => [
      { codigo: "9999", formato: "ean_13" as const },
    ]);
    const dec = criarDecodificadorDuble({
      motor: "nativo",
      entrada: "video",
      detectar,
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const aoLer = vi.fn(() => {
      throw new Error("erro síncrono no chamador");
    });

    await montar({
      ativo: true,
      modo: "unico",
      aoLer,
      intervaloMs: 50,
      midia: { getUserMedia: vi.fn(async () => s1.stream) },
      criarDecodificador: vi.fn(async () => dec),
    });
    await fluirPromessas();
    await avancar(200);

    expect(aoLer).toHaveBeenCalledTimes(1);
    expect(s1.track.stop).toHaveBeenCalledTimes(1);
    expect(dec.encerrar).toHaveBeenCalledTimes(1);
    expect(texto("estado")).toBe("ocioso");

    const chamadasAntes = detectar.mock.calls.length;
    await avancar(400);
    expect(detectar.mock.calls.length).toBe(chamadasAntes);
  });

  it("4A. voltar do segundo plano com track viva chama video.play() sem rechamar getUserMedia", async () => {
    const s1 = criarStreamControlado();
    const playSpy = vi.fn(() => Promise.resolve());
    Object.defineProperty(HTMLMediaElement.prototype, "play", {
      configurable: true,
      writable: true,
      value: playSpy,
    });
    const getUserMedia = vi.fn(async () => s1.stream);
    const dec = criarDecodificadorDuble({ motor: "nativo", entrada: "video" });

    await montar({
      ativo: true,
      aoLer: vi.fn(),
      midia: { getUserMedia },
      criarDecodificador: vi.fn(async () => dec),
    });
    await fluirPromessas();
    expect(texto("estado")).toBe("lendo");
    playSpy.mockClear();

    escondido = true;
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(texto("estado")).toBe("pausado");

    // Rejeição de play() no retorno também não pode vazar unhandled rejection.
    playSpy.mockRejectedValueOnce(
      new DOMException("autoplay", "NotAllowedError"),
    );
    escondido = false;
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await Promise.resolve();
    });

    expect(texto("estado")).toBe("lendo");
    expect(playSpy).toHaveBeenCalledTimes(1);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(s1.track.stop).not.toHaveBeenCalled();
  });

  it("4B. track encerrada em segundo plano NÃO chama getUserMedia oculta, e religa ao voltar visível", async () => {
    const s1 = criarStreamControlado();
    const s2 = criarStreamControlado();
    const getUserMedia = vi
      .fn()
      .mockResolvedValueOnce(s1.stream)
      .mockResolvedValueOnce(s2.stream);
    const dec1 = criarDecodificadorDuble({ motor: "nativo", entrada: "video" });
    const dec2 = criarDecodificadorDuble({ motor: "nativo", entrada: "video" });
    const criarDecodificador = vi
      .fn()
      .mockResolvedValueOnce(dec1)
      .mockResolvedValueOnce(dec2);

    await montar({
      ativo: true,
      aoLer: vi.fn(),
      midia: { getUserMedia },
      criarDecodificador,
    });
    await fluirPromessas();
    expect(texto("estado")).toBe("lendo");
    expect(s1.track.addEventListener).toHaveBeenCalledWith(
      "ended",
      expect.any(Function),
    );

    // Vai para segundo plano e o SO encerra a track.
    escondido = true;
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(texto("estado")).toBe("pausado");

    act(() => {
      s1.track.encerrar();
    });
    await fluirPromessas();

    // Em segundo plano NUNCA chama getUserMedia.
    expect(getUserMedia).toHaveBeenCalledTimes(1);

    // Volta visível: agora religa limpo.
    escondido = false;
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await fluirPromessas();

    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(s1.track.removeEventListener).toHaveBeenCalledWith(
      "ended",
      expect.any(Function),
    );
    expect(dec1.encerrar).toHaveBeenCalledTimes(1);
    expect(videoEl().srcObject).toBe(s2.stream);
    expect(texto("estado")).toBe("lendo");
  });

  it("4C. track encerrada em primeiro plano religa uma vez e não entra em loop infinito se morrer de novo", async () => {
    const s1 = criarStreamControlado();
    const s2 = criarStreamControlado();
    const s3 = criarStreamControlado();
    const getUserMedia = vi
      .fn()
      .mockResolvedValueOnce(s1.stream)
      .mockResolvedValueOnce(s2.stream)
      .mockResolvedValueOnce(s3.stream);
    const criarDecodificador = vi.fn(async () =>
      criarDecodificadorDuble({ motor: "nativo", entrada: "video" }),
    );

    await montar({
      ativo: true,
      aoLer: vi.fn(),
      midia: { getUserMedia },
      criarDecodificador,
    });
    await fluirPromessas();
    expect(texto("estado")).toBe("lendo");

    // 1ª queda em primeiro plano: religa automaticamente uma vez.
    act(() => {
      s1.track.encerrar();
    });
    await fluirPromessas();
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(videoEl().srcObject).toBe(s2.stream);
    expect(texto("estado")).toBe("lendo");

    // 2ª queda imediata seguida: trava o loop infinito e vai para erro.
    act(() => {
      s2.track.encerrar();
    });
    await fluirPromessas();
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(texto("estado")).toBe("erro");

    // Tentar de novo pelo usuário zera o freio e religa.
    act(() => {
      clicar("tentar-de-novo");
    });
    await fluirPromessas();
    expect(getUserMedia).toHaveBeenCalledTimes(3);
    expect(texto("estado")).toBe("lendo");
  });

  it("4D. track que muda readyState para 'ended' em segundo plano sem evento 'ended' religa em cada ida e volta do turno", async () => {
    const s1 = criarStreamControlado();
    const s2 = criarStreamControlado();
    const s3 = criarStreamControlado();
    const getUserMedia = vi
      .fn()
      .mockResolvedValueOnce(s1.stream)
      .mockResolvedValueOnce(s2.stream)
      .mockResolvedValueOnce(s3.stream);
    const criarDecodificador = vi.fn(async () =>
      criarDecodificadorDuble({ motor: "nativo", entrada: "video" }),
    );

    await montar({
      ativo: true,
      aoLer: vi.fn(),
      midia: { getUserMedia },
      criarDecodificador,
    });
    await fluirPromessas();
    expect(texto("estado")).toBe("lendo");

    // 1ª ida/volta: SO mata a track silenciosamente (sem disparar evento "ended").
    escondido = true;
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    s1.track.readyState = "ended";
    escondido = false;
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await fluirPromessas();
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(videoEl().srcObject).toBe(s2.stream);
    expect(texto("estado")).toBe("lendo");

    // 2ª ida/volta no mesmo turno: como s2 estava viva ao esconder, zera o
    // contador e religa normalmente ao voltar.
    escondido = true;
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    s2.track.readyState = "ended";
    escondido = false;
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await fluirPromessas();
    expect(getUserMedia).toHaveBeenCalledTimes(3);
    expect(videoEl().srcObject).toBe(s3.stream);
    expect(texto("estado")).toBe("lendo");
  });

  it("5A. pistola USB normaliza espaços, preserva zeros à esquerda e ignora só-espaços", async () => {
    const aoLer = vi.fn();
    await montar({ ativo: false, aoLer });
    await fluirPromessas();

    function bipar(teclas: readonly string[]): boolean {
      let enterCancelado = false;
      for (const key of [...teclas, "Enter"]) {
        const evento = new KeyboardEvent("keydown", {
          key,
          bubbles: true,
          cancelable: true,
        });
        act(() => {
          document.body.dispatchEvent(evento);
        });
        if (key === "Enter") enterCancelado = evento.defaultPrevented;
      }
      return enterCancelado;
    }

    // Só espaços: não entrega nada e não cancela o Enter.
    expect(bipar([" ", " ", " ", " ", " "])).toBe(false);
    expect(aoLer).not.toHaveBeenCalled();

    // Código com espaços internos/nas pontas e zeros à esquerda.
    expect(bipar([..."  00 12345  "])).toBe(true);
    expect(aoLer).toHaveBeenCalledTimes(1);
    expect(aoLer).toHaveBeenCalledWith({
      codigo: "0012345",
      formato: "desconhecido",
      deTeclado: true,
    });
  });

  it("6.1. inicia em 'pausado' se document.hidden já for true e só decodifica ao ficar visível", async () => {
    escondido = true;
    const s1 = criarStreamControlado();
    const detectar = vi.fn(async () => []);
    const dec = criarDecodificadorDuble({
      motor: "nativo",
      entrada: "video",
      detectar,
    });

    await montar({
      ativo: true,
      aoLer: vi.fn(),
      intervaloMs: 50,
      midia: { getUserMedia: vi.fn(async () => s1.stream) },
      criarDecodificador: vi.fn(async () => dec),
    });
    await fluirPromessas();

    expect(texto("estado")).toBe("pausado");
    await avancar(300);
    expect(detectar).not.toHaveBeenCalled();

    escondido = false;
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(texto("estado")).toBe("lendo");

    await avancar(200);
    expect(detectar.mock.calls.length).toBeGreaterThan(0);
  });

  it("6.3. canvas só reatribui width/height quando mudam e zera ao parar", async () => {
    const s1 = criarStreamControlado();
    const dec = criarDecodificadorDuble({
      motor: "zxing",
      entrada: "imageData",
      detectar: vi.fn(async () => []),
    });
    const imagem = {
      data: new Uint8ClampedArray(4),
      width: 640,
      height: 480,
    } as unknown as ImageData;
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage,
      getImageData: vi.fn(() => imagem),
    } as unknown as CanvasRenderingContext2D);

    let canvasCriado: HTMLCanvasElement | null = null;
    const atribuicoesLargura: number[] = [];
    const atribuicoesAltura: number[] = [];
    const createElementOriginal = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
      const el = createElementOriginal(tag);
      if (tag === "canvas") {
        canvasCriado = el as HTMLCanvasElement;
        let w = 300;
        let h = 150;
        Object.defineProperty(el, "width", {
          configurable: true,
          get: () => w,
          set: (v: number) => {
            w = v;
            atribuicoesLargura.push(v);
          },
        });
        Object.defineProperty(el, "height", {
          configurable: true,
          get: () => h,
          set: (v: number) => {
            h = v;
            atribuicoesAltura.push(v);
          },
        });
      }
      return el;
    }) as typeof document.createElement);

    await montar({
      ativo: true,
      aoLer: vi.fn(),
      intervaloMs: 50,
      midia: { getUserMedia: vi.fn(async () => s1.stream) },
      criarDecodificador: vi.fn(async () => dec),
    });
    await fluirPromessas();

    Object.defineProperty(videoEl(), "videoWidth", {
      configurable: true,
      get: () => 640,
    });
    Object.defineProperty(videoEl(), "videoHeight", {
      configurable: true,
      get: () => 480,
    });

    await avancar(300);
    expect(drawImage.mock.calls.length).toBeGreaterThanOrEqual(3);
    // Só atribuiu 1 vez (640 e 480), não a cada quadro.
    expect(atribuicoesLargura).toEqual([640]);
    expect(atribuicoesAltura).toEqual([480]);

    // Ao parar a câmera, zera width e height para liberar memória do bitmap.
    await montar({
      ativo: false,
      aoLer: vi.fn(),
      midia: { getUserMedia: vi.fn(async () => s1.stream) },
      criarDecodificador: vi.fn(async () => dec),
    });

    expect(canvasCriado).not.toBeNull();
    expect((canvasCriado as unknown as HTMLCanvasElement).width).toBe(0);
    expect((canvasCriado as unknown as HTMLCanvasElement).height).toBe(0);
  });

  it("6.4. sem <video> anexado (refDoVideo.current === null), solta o stream e não mente estado 'lendo'", async () => {
    const s1 = criarStreamControlado();
    const criarDecodificador = vi.fn(async () =>
      criarDecodificadorDuble({ motor: "nativo", entrada: "video" }),
    );

    await montar(
      {
        ativo: true,
        aoLer: vi.fn(),
        midia: { getUserMedia: vi.fn(async () => s1.stream) },
        criarDecodificador,
      },
      true,
    );
    await fluirPromessas();

    expect(s1.track.stop).toHaveBeenCalledTimes(1);
    expect(criarDecodificador).not.toHaveBeenCalled();
    expect(texto("estado")).toBe("ocioso");
  });
});
