// @vitest-environment jsdom
// Tempo em que a câmera NÃO podia ler (desligada, app escondido, leitor ainda
// carregando) não conta como "a peça saiu do quadro". Sem isso, ao voltar, a
// mesma etiqueta à vista somava outra unidade na venda (ou reabria "Escolher
// variação"). Exercita o hook de verdade, com o debounce de verdade.
import type { OpcoesDoLeitorDeCodigo } from "@/hooks/useLeitorDeCodigo";
import { useLeitorDeCodigo } from "@/hooks/useLeitorDeCodigo";
import type { Decodificador, Leitura } from "@/lib/leitor/decodificador";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function Sonda(props: { readonly opcoes: OpcoesDoLeitorDeCodigo }) {
  const { refDoVideo } = useLeitorDeCodigo(props.opcoes);
  return <video ref={refDoVideo} muted playsInline autoPlay />;
}

const PECA: Leitura = { codigo: "7891000315507", formato: "ean_13" };

describe("câmera sem poder ler não conta como peça fora do quadro", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let oculto = false;
  /** A etiqueta está na frente da câmera? */
  let naFrente = true;
  /** Quanto cada quadro demora para ser decodificado. */
  let demoraDoQuadroMs = 0;
  /** Quantos dos próximos quadros saem sem código (foco, exposição). */
  let quadrosSemLeitura = 0;
  const aoLer = vi.fn();

  const dec: Decodificador = {
    motor: "nativo",
    entrada: "video",
    formatos: ["ean_13"],
    detectar: vi.fn(async () => {
      if (demoraDoQuadroMs > 0) {
        await new Promise((resolver) => setTimeout(resolver, demoraDoQuadroMs));
      }
      if (quadrosSemLeitura > 0) {
        quadrosSemLeitura -= 1;
        return [];
      }
      return naFrente ? [PECA] : [];
    }),
    encerrar: vi.fn(),
  };
  const midia = {
    getUserMedia: vi.fn(
      async () =>
        ({ getTracks: () => [{ stop: vi.fn() }] }) as unknown as MediaStream,
    ),
  };
  const criarDecodificador = vi.fn(async () => dec);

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
    oculto = false;
    naFrente = true;
    demoraDoQuadroMs = 0;
    quadrosSemLeitura = 0;
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => oculto,
    });
    aoLer.mockClear();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    Reflect.deleteProperty(document, "hidden");
    vi.useRealTimers();
  });

  async function avancar(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  async function camera(ativo: boolean) {
    await act(async () => {
      raiz.render(
        <Sonda
          opcoes={{
            ativo,
            aoLer,
            intervaloMs: 100,
            midia,
            criarDecodificador,
            feedback: null,
          }}
        />,
      );
    });
    await avancar(0);
  }

  async function esconderApp(escondido: boolean) {
    oculto = escondido;
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
  }

  async function lerAPrimeiraVez() {
    await camera(true);
    await avancar(400);
    expect(aoLer).toHaveBeenCalledTimes(1);
  }

  it("câmera desligada por 5 s e religada com a mesma etiqueta à vista não soma outra", async () => {
    await lerAPrimeiraVez();
    await camera(false);
    await avancar(5000);
    await camera(true);
    await avancar(2000);
    expect(aoLer).toHaveBeenCalledTimes(1);
  });

  it("app escondido por 5 s e de volta com a mesma etiqueta à vista não soma outra", async () => {
    await lerAPrimeiraVez();
    await esconderApp(true);
    await avancar(5000);
    await esconderApp(false);
    await avancar(2000);
    expect(aoLer).toHaveBeenCalledTimes(1);
  });

  it("leitor que demora 3 s no primeiro quadro depois de religar não conta a demora como saída", async () => {
    await lerAPrimeiraVez();
    await camera(false);
    await avancar(2000);
    demoraDoQuadroMs = 3000;
    await camera(true);
    await avancar(3200);
    demoraDoQuadroMs = 0;
    await avancar(2000);
    expect(aoLer).toHaveBeenCalledTimes(1);
  });

  it("depois de voltar, tirar a peça por mais de 1 s e mostrar de novo soma (bipe de propósito)", async () => {
    await lerAPrimeiraVez();
    await camera(false);
    await avancar(5000);
    await camera(true);
    await avancar(500);
    naFrente = false;
    await avancar(1500);
    naFrente = true;
    await avancar(400);
    expect(aoLer).toHaveBeenCalledTimes(2);
  });

  it("peça que já tinha saído antes de a câmera desligar vale assim que a câmera volta", async () => {
    await lerAPrimeiraVez();
    naFrente = false;
    await avancar(2000);
    await camera(false);
    await avancar(5000);
    naFrente = true;
    await camera(true);
    await avancar(400);
    expect(aoLer).toHaveBeenCalledTimes(2);
  });

  it.each([
    { quadros: 2, demoraMs: 184 },
    { quadros: 3, demoraMs: 84 },
  ])(
    "câmera religada com $quadros quadros sem leitura não soma a mesma etiqueta",
    async ({ quadros, demoraMs }) => {
      await lerAPrimeiraVez();
      await camera(false);
      await avancar(5000);
      quadrosSemLeitura = quadros;
      demoraDoQuadroMs = demoraMs;
      await camera(true);
      await avancar(3000);
      expect(quadrosSemLeitura).toBe(0);
      expect(aoLer).toHaveBeenCalledTimes(1);
    },
  );

  it("quadro a cada ~520 ms: segunda peça igual mostrada depois de 1,2 s soma", async () => {
    // 404 ms decodificando + ~116 ms de espera entre um quadro e outro.
    demoraDoQuadroMs = 404;
    await camera(true);
    await avancar(3000);
    expect(aoLer).toHaveBeenCalledTimes(1);
    naFrente = false;
    await avancar(1200);
    naFrente = true;
    await avancar(1200);
    expect(aoLer).toHaveBeenCalledTimes(2);
  });

  it("aparelho lento (700 ms por quadro) ainda aceita a segunda peça depois de tirar a primeira", async () => {
    demoraDoQuadroMs = 700;
    await camera(true);
    await avancar(3000);
    expect(aoLer).toHaveBeenCalledTimes(1);
    naFrente = false;
    await avancar(10_000);
    naFrente = true;
    await avancar(2000);
    expect(aoLer).toHaveBeenCalledTimes(2);
  });
});
