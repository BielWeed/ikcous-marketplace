// @vitest-environment jsdom
/**
 * No 3G instavel, o carregamento de uma aba principal (Inicio, Favoritos,
 * Carrinho, Perfil) falhava e a cliente via "Falha Operacional - erro ao
 * carregar este bloco de controle" (texto de painel do lojista). O botao nao
 * resolvia e voltar a aba tambem nao: so fechando e reabrindo o app.
 *
 * O DUBLE E FIEL AO NAVEGADOR (medido no Chromium 152): o `import()` que
 * falhou uma vez MEMORIZA a falha e devolve a mesma rejeicao sem ir ao
 * servidor, mesmo com o servidor ja recuperado. So uma recarga da pagina zera
 * essa memoria. Por isso "Tentar de novo" com rede boa RECARREGA - e isso
 * nunca pode gastar o orcamento de `recuperacao-chunk` nem virar laco.
 */
import {
  CHAVE_RECARGAS_DE_ABA_QUE_FALHOU,
  JANELA_RECARGAS_DE_ABA_QUE_FALHOU_MS,
  MAX_RECARGAS_DE_ABA_QUE_FALHOU,
  PRAZO_DA_PAGINA_SAIR_MS,
  reservarRecargaDeAbaQueFalhou,
} from "@/lib/recarga-de-aba-que-falhou";
import { Suspense, act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo publico.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const CHAVE_RECUPERACAO_CHUNK = "pwa_chunk_recovery";
const CHAVE_ATIVA = `${CHAVE_RECUPERACAO_CHUNK}:0.0.0-dev`;
const FALHA_DE_CHUNK =
  "Failed to fetch dynamically imported module: http://x/assets/Favoritos-abc.js";

const TELA_NAO_BAIXOU = "Não conseguimos carregar esta tela.";
const FRASE_DE_REDE = "Verifique sua conexão.";
const FRASE_FECHE_E_ABRA = "Feche e abra o app de novo.";
const FRASE_PRIMEIRA_VEZ = "Use o botão Tentar de novo.";
const FRASE_AINDA_CARREGANDO =
  "Ainda carregando… se nada mudar, use o botão de novo.";

const Tela = () => <div>favoritos carregados</div>;

function criarStorage(): Storage {
  const armazem = new Map<string, string>();
  return {
    getItem: (chave: string) => armazem.get(chave) ?? null,
    setItem: (chave: string, valor: string) => {
      armazem.set(chave, String(valor));
    },
    removeItem: (chave: string) => {
      armazem.delete(chave);
    },
    clear: () => armazem.clear(),
    key: () => null,
    get length() {
      return armazem.size;
    },
  } as Storage;
}

/** O navegador: memoriza a falha do import ate a pagina ser recarregada. */
class NavegadorFiel {
  servidorOk = false;
  pedidosAoServidor = 0;
  private memoria = new Map<string, Promise<{ default: typeof Tela }>>();

  importar(url: string): Promise<{ default: typeof Tela }> {
    const lembrada = this.memoria.get(url);
    if (lembrada) return lembrada; // falha (ou sucesso) memorizada: sem rede
    this.pedidosAoServidor += 1;
    const resposta: Promise<{ default: typeof Tela }> = this.servidorOk
      ? Promise.resolve({ default: Tela })
      : Promise.reject(new Error(FALHA_DE_CHUNK));
    resposta.catch(() => {}); // a rejeicao e tratada por quem importa
    this.memoria.set(url, resposta);
    return resposta;
  }

  /** Recarregar a pagina zera a memoria do navegador. */
  recarregar() {
    this.memoria.clear();
  }
}

let raiz: Root;
let hospedeiro: HTMLDivElement;
let onLineOriginal: boolean;
let navegador: NavegadorFiel;
const reloadEspiao = vi.fn<() => void>();
const replaceEspiao = vi.fn<() => void>();

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("localStorage", criarStorage());
  vi.stubGlobal("sessionStorage", criarStorage());
  navegador = new NavegadorFiel();
  reloadEspiao.mockReset();
  reloadEspiao.mockImplementation(() => navegador.recarregar());
  replaceEspiao.mockReset();
  replaceEspiao.mockImplementation(() => navegador.recarregar());
  onLineOriginal = navigator.onLine;
  Object.defineProperty(window, "location", {
    configurable: true,
    value: {
      ...window.location,
      pathname: "/loja",
      search: "",
      reload: reloadEspiao,
      replace: replaceEspiao,
    },
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => {
    raiz.unmount();
  });
  hospedeiro.remove();
  Object.defineProperty(navigator, "onLine", {
    configurable: true,
    get: () => onLineOriginal,
  });
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function definirOnLine(valor: boolean) {
  Object.defineProperty(navigator, "onLine", {
    configurable: true,
    get: () => valor,
  });
}

function instalarSondaDeRede(redeBoa: boolean) {
  vi.stubGlobal(
    "fetch",
    redeBoa
      ? vi.fn(
          async () =>
            new Response(JSON.stringify({ version: "1.0.0-x" }), {
              status: 200,
              headers: { "content-type": "application/json" },
            }),
        )
      : vi.fn(async () => {
          throw new TypeError("Failed to fetch");
        }),
  );
}

function botaoPorTexto(texto: string): HTMLButtonElement | undefined {
  return [...hospedeiro.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

async function descarregar() {
  await act(async () => {
    for (let i = 0; i < 24; i++) await Promise.resolve();
  });
}

/** Os modulos do APP, lidos do registro atual: depois de `vi.resetModules()`
 * vem uma copia nova com a memoria zerada (React fica de fora, e e um so). */
async function modulosDoApp() {
  const { LocalErrorBoundary } = await import(
    "@/components/ui/custom/LocalErrorBoundary"
  );
  const { lazyWithPreload } = await import("@/utils/lazyWithPreload");
  return { LocalErrorBoundary, lazyWithPreload };
}

/** Uma carga da pagina: modulo novo (estado do lazy zerado) + tela montada. */
async function montarPagina() {
  const { LocalErrorBoundary, lazyWithPreload } = await modulosDoApp();
  const Aba = lazyWithPreload(() => navegador.importar("Favoritos-abc.js"));
  async function renderizar(telaAtiva: boolean) {
    await act(async () => {
      raiz.render(
        <LocalErrorBoundary telaAtiva={telaAtiva}>
          <Suspense fallback={<div>carregando</div>}>
            <Aba />
          </Suspense>
        </LocalErrorBoundary>,
      );
    });
    await descarregar();
  }

  await renderizar(true);
  return renderizar;
}

/** O que o navegador faz depois do `location.reload()`: a pagina morre (os
 * timers dela vao junto), a memoria dos modulos zera, e so o sessionStorage
 * e o localStorage ficam. */
async function recarregarPagina() {
  await act(async () => {
    raiz.unmount();
  });
  vi.clearAllTimers();
  vi.resetModules();
  raiz = createRoot(hospedeiro);
  await montarPagina();
}

async function tocarEmTentarDeNovo() {
  const botao = botaoPorTexto("Tentar de novo");
  expect(botao).toBeDefined();
  await act(async () => {
    botao?.click();
  });
  await descarregar();
}

function recargasGastas(): number {
  const cru = sessionStorage.getItem(CHAVE_RECARGAS_DE_ABA_QUE_FALHOU);
  return cru ? (JSON.parse(cru) as { count: number }).count : 0;
}

describe("aba principal que falhou ao carregar - a cliente consegue se recuperar", () => {
  it("o duble e fiel: depois de falhar, o navegador nao vai mais ao servidor", async () => {
    definirOnLine(true);
    instalarSondaDeRede(true);
    await montarPagina();
    navegador.servidorOk = true; // a rede voltou, mas...

    await expect(navegador.importar("Favoritos-abc.js")).rejects.toThrow(
      FALHA_DE_CHUNK,
    );
    expect(navegador.pedidosAoServidor).toBe(1);
  });

  it("falha de chunk mostra frase simples, sem texto de painel e sem culpar a rede sem prova", async () => {
    definirOnLine(true);
    // A tela testa a internet ao aparecer: aqui a rede responde.
    instalarSondaDeRede(true);

    await montarPagina();

    expect(hospedeiro.textContent).toContain(TELA_NAO_BAIXOU);
    expect(hospedeiro.textContent).toContain(FRASE_PRIMEIRA_VEZ);
    expect(hospedeiro.textContent).not.toContain(FRASE_DE_REDE);
    expect(hospedeiro.textContent).not.toContain("Falha Operacional");
    expect(hospedeiro.textContent).not.toContain("bloco de controle");
    expect(botaoPorTexto("Tentar de novo")).toBeDefined();
  });

  it("o aviso usa so cores do tema (legivel no tema claro): nada de cores fixas de tema escuro", async () => {
    definirOnLine(true);
    instalarSondaDeRede(true);

    await montarPagina();

    const html = hospedeiro.innerHTML;
    for (const fixa of [
      "text-zinc-",
      "bg-white",
      "text-black",
      "hover:bg-zinc",
    ]) {
      expect(html).not.toContain(fixa);
    }
    const frase = hospedeiro.querySelector("p");
    expect(frase?.className).toContain("text-foreground");
    // Botao do estilo padrao do projeto com borda (variante outline).
    const botao = botaoPorTexto("Tentar de novo");
    expect(botao?.className).toMatch(/\bborder\b/);
    expect(botao?.className).toContain("bg-background");
  });

  it.each(["desmontou", "escondeu", "ficou"])(
    "sonda do botão responde depois da espera (a tela %s): só recarrega se a tela ficou ativa",
    async (destino) => {
      definirOnLine(true);
      instalarSondaDeRede(true);
      const renderizar = await montarPagina();

      const { promise, resolve } = Promise.withResolvers<Response>();
      const buscar = vi.fn(() => promise);
      vi.stubGlobal("fetch", buscar);
      await tocarEmTentarDeNovo();
      expect(buscar).toHaveBeenCalledTimes(1);
      expect(reloadEspiao).not.toHaveBeenCalled();

      if (destino === "desmontou") {
        await act(async () => {
          raiz.render(<div>Minha conta</div>);
        });
        expect(hospedeiro.textContent).toBe("Minha conta");
      } else if (destino === "escondeu") {
        await renderizar(false);
        expect(hospedeiro.textContent).toContain(TELA_NAO_BAIXOU);
      }

      resolve(
        new Response(JSON.stringify({ version: "1.0.0-x" }), {
          headers: { "content-type": "application/json" },
        }),
      );
      await descarregar();

      const esperado = destino === "ficou" ? 1 : 0;
      expect(reloadEspiao).toHaveBeenCalledTimes(esperado);
      expect(recargasGastas()).toBe(esperado);

      if (destino === "escondeu") {
        instalarSondaDeRede(true);
        await renderizar(true);
        await tocarEmTentarDeNovo();
        expect(reloadEspiao).toHaveBeenCalledTimes(1);
      }
    },
  );

  it("rede boa: 'Tentar de novo' RECARREGA a pagina, sem gastar o orcamento de versao, e a aba carrega", async () => {
    definirOnLine(true);
    instalarSondaDeRede(true);
    await montarPagina();
    navegador.servidorOk = true; // a rede voltou

    await tocarEmTentarDeNovo();

    expect(reloadEspiao).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(CHAVE_RECUPERACAO_CHUNK)).toBeNull();
    expect(localStorage.getItem(CHAVE_ATIVA)).toBeNull();
    expect(localStorage.getItem("pwa_reload_reason")).toBe(
      "recuperacao-erro-modulo",
    );
    // O duble provou: sem a recarga o servidor nem seria consultado.
    expect(navegador.pedidosAoServidor).toBe(1);

    await recarregarPagina();

    expect(hospedeiro.textContent).toBe("favoritos carregados");
    expect(navegador.pedidosAoServidor).toBe(2);
  });

  it("rede ruim: nao recarrega, diz para verificar a conexao e o botao volta a funcionar", async () => {
    definirOnLine(true);
    instalarSondaDeRede(false);
    await montarPagina();

    await tocarEmTentarDeNovo();

    expect(reloadEspiao).not.toHaveBeenCalled();
    expect(recargasGastas()).toBe(0);
    expect(localStorage.getItem(CHAVE_RECUPERACAO_CHUNK)).toBeNull();
    expect(localStorage.getItem(CHAVE_ATIVA)).toBeNull();
    expect(hospedeiro.textContent).toContain(TELA_NAO_BAIXOU);
    expect(hospedeiro.textContent).toContain(FRASE_DE_REDE);
    expect(botaoPorTexto("Tentar de novo")?.disabled).toBe(false);

    // A rede volta: o MESMO botao agora recarrega.
    instalarSondaDeRede(true);
    await tocarEmTentarDeNovo();
    expect(reloadEspiao).toHaveBeenCalledTimes(1);
  });

  it("sem internet de cara (navigator.onLine=false) a frase ja fala da conexao", async () => {
    definirOnLine(false);

    await montarPagina();

    expect(hospedeiro.textContent).toContain(FRASE_DE_REDE);
  });

  it("guarda de laco: so 2 recargas por janela; a 3a mostra 'feche e abra', sem botao e sem recarregar", async () => {
    definirOnLine(true);
    instalarSondaDeRede(true);
    await montarPagina(); // servidor segue falhando (arquivo realmente ausente)

    for (let i = 0; i < MAX_RECARGAS_DE_ABA_QUE_FALHOU; i++) {
      await tocarEmTentarDeNovo();
      await recarregarPagina();
    }
    expect(reloadEspiao).toHaveBeenCalledTimes(1);
    expect(replaceEspiao).toHaveBeenCalledTimes(1);

    await tocarEmTentarDeNovo();

    expect(reloadEspiao).toHaveBeenCalledTimes(1);
    expect(replaceEspiao).toHaveBeenCalledTimes(1);
    expect(hospedeiro.textContent).toContain(FRASE_FECHE_E_ABRA);
    expect(hospedeiro.textContent).not.toContain(FRASE_DE_REDE);
    expect(botaoPorTexto("Tentar de novo")).toBeUndefined();
    expect(localStorage.getItem(CHAVE_RECUPERACAO_CHUNK)).toBeNull();
    expect(localStorage.getItem(CHAVE_ATIVA)).toBeNull();
  });

  it("quando o botao some ('feche e abra'), o foco vai para o proprio aviso", async () => {
    definirOnLine(true);
    instalarSondaDeRede(true);
    await montarPagina();
    for (let i = 0; i < MAX_RECARGAS_DE_ABA_QUE_FALHOU; i++) {
      await tocarEmTentarDeNovo();
      await recarregarPagina();
    }
    // O foco estava no botao que a cliente tocou.
    botaoPorTexto("Tentar de novo")?.focus();
    expect(document.activeElement?.tagName).toBe("BUTTON");

    await tocarEmTentarDeNovo();

    const aviso = hospedeiro.querySelector('[role="alert"]');
    expect(aviso).not.toBeNull();
    expect(document.activeElement).toBe(aviso);
  });

  it("lojista CANCELA o aviso do navegador: o botao volta depois do prazo, mas a recarga continua gasta", async () => {
    definirOnLine(true);
    instalarSondaDeRede(true);
    await montarPagina();

    // O reload nao descarrega a pagina (beforeunload cancelado no painel).
    await tocarEmTentarDeNovo();
    expect(reloadEspiao).toHaveBeenCalledTimes(1);
    expect(recargasGastas()).toBe(1);
    expect(botaoPorTexto("Tentar de novo")?.disabled).toBe(true);

    // Antes do prazo nada muda: a pagina ainda pode estar saindo.
    await act(async () => {
      vi.advanceTimersByTime(PRAZO_DA_PAGINA_SAIR_MS - 1);
    });
    await descarregar();
    expect(botaoPorTexto("Tentar de novo")?.disabled).toBe(true);
    expect(recargasGastas()).toBe(1);

    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    await descarregar();

    expect(botaoPorTexto("Tentar de novo")?.disabled).toBe(false);
    // Custo aceito: o prazo NAO consegue separar "cancelou" de "esta lenta",
    // entao nunca devolve a reserva - cancelar o aviso gasta 1 recarga.
    expect(recargasGastas()).toBe(1);
    // Uma recarga pode estar a caminho (3G lento): a frase nao manda "tocar"
    // como se nada tivesse acontecido, e nao culpa a rede.
    expect(hospedeiro.textContent).toContain(FRASE_AINDA_CARREGANDO);
    expect(hospedeiro.textContent).not.toContain(FRASE_PRIMEIRA_VEZ);
    expect(hospedeiro.textContent).not.toContain(FRASE_DE_REDE);
  });

  it("cancelar o aviso varias vezes gasta as recargas da janela e acaba em 'feche e abra' (nao fica tocando para sempre)", async () => {
    definirOnLine(true);
    instalarSondaDeRede(true);
    await montarPagina();

    for (let i = 0; i < MAX_RECARGAS_DE_ABA_QUE_FALHOU; i++) {
      await tocarEmTentarDeNovo();
      await act(async () => {
        vi.advanceTimersByTime(PRAZO_DA_PAGINA_SAIR_MS);
      });
      await descarregar();
      expect(botaoPorTexto("Tentar de novo")?.disabled).toBe(false);
    }
    expect(recargasGastas()).toBe(MAX_RECARGAS_DE_ABA_QUE_FALHOU);

    await tocarEmTentarDeNovo();

    expect(reloadEspiao).toHaveBeenCalledTimes(1);
    expect(replaceEspiao).toHaveBeenCalledTimes(1);
    expect(hospedeiro.textContent).toContain(FRASE_FECHE_E_ABRA);
    expect(botaoPorTexto("Tentar de novo")).toBeUndefined();
  });

  it("recarga LENTA (3G): a pagina velha segue viva alem do prazo e a reserva NAO e devolvida", async () => {
    definirOnLine(true);
    instalarSondaDeRede(true);
    await montarPagina();
    const HTML_DEMORA_MS = 6000; // medido no Chromium: pagina nova em 6 s

    for (let i = 0; i < MAX_RECARGAS_DE_ABA_QUE_FALHOU; i++) {
      await tocarEmTentarDeNovo();
      await act(async () => {
        vi.advanceTimersByTime(HTML_DEMORA_MS);
      });
      await descarregar();
      // Passado o prazo o botao reaparece, mas a recarga que esta a caminho
      // continua contada: o contador nunca anda para tras.
      expect(recargasGastas()).toBe(i + 1);
      // ... e a pagina nova finalmente chega (sessionStorage mantido).
      await recarregarPagina();
      expect(recargasGastas()).toBe(i + 1);
    }

    await tocarEmTentarDeNovo();

    expect(reloadEspiao).toHaveBeenCalledTimes(1);
    expect(replaceEspiao).toHaveBeenCalledTimes(1);
    expect(hospedeiro.textContent).toContain(FRASE_FECHE_E_ABRA);
  });

  it("falha que NAO e de chunk mantem o comportamento de antes", async () => {
    definirOnLine(true);
    const { LocalErrorBoundary, lazyWithPreload } = await modulosDoApp();
    const Aba = lazyWithPreload(async () => {
      throw new Error("cannot read properties of undefined");
    });
    await act(async () => {
      raiz.render(
        <LocalErrorBoundary>
          <Suspense fallback={<div>carregando</div>}>
            <Aba />
          </Suspense>
        </LocalErrorBoundary>,
      );
    });
    await descarregar();

    expect(hospedeiro.textContent).toContain("Esta parte não abriu");
    expect(hospedeiro.textContent).not.toContain(TELA_NAO_BAIXOU);
    expect(botaoPorTexto("Tentar Novamente")).toBeDefined();
    expect(botaoPorTexto("Tentar de novo")).toBeUndefined();
    expect(reloadEspiao).not.toHaveBeenCalled();
    expect(localStorage.getItem(CHAVE_RECUPERACAO_CHUNK)).toBeNull();
    expect(localStorage.getItem(CHAVE_ATIVA)).toBeNull();
  });

  // UI-191 (G5): as abas da LOJA (Início, Favoritos, Carrinho, Perfil) usavam o
  // cartão escuro do painel ("Falha Operacional", "bloco de controle", pilha
  // técnica). A variante "cliente" fala como loja e não mostra rastro técnico;
  // o painel (padrão) continua exatamente como acima.
  it("variante cliente: texto de cliente, botão que tenta de novo e NENHUM rastro técnico", async () => {
    definirOnLine(true);
    const { LocalErrorBoundary } = await modulosDoApp();
    let falhar = true;
    function Aba() {
      if (falhar) throw new Error("cannot read properties of undefined (x)");
      return <div>aba voltou</div>;
    }
    await act(async () => {
      raiz.render(
        <LocalErrorBoundary variante="cliente">
          <Aba />
        </LocalErrorBoundary>,
      );
    });

    const texto = hospedeiro.textContent ?? "";
    expect(texto).toContain("Algo deu errado nesta tela");
    expect(texto).not.toMatch(/falha operacional|bloco de controle/i);
    expect(texto).not.toMatch(/detalhes t[ée]cnicos|stack|cannot read/i);
    expect(texto).not.toContain("Tentar Novamente");
    expect(hospedeiro.querySelector("pre")).toBeNull();
    expect(hospedeiro.querySelector('[role="alert"]')).not.toBeNull();

    // O botão tenta DE NOVO a mesma tela (não recarrega a página).
    falhar = false;
    await act(async () => {
      botaoPorTexto("Tentar de novo")!.click();
    });
    expect(hospedeiro.textContent).toContain("aba voltou");
    expect(reloadEspiao).not.toHaveBeenCalled();
  });

  it("variante cliente com tela que não baixou: segue a frase de chunk de sempre", async () => {
    definirOnLine(true);
    instalarSondaDeRede(true);
    const { LocalErrorBoundary, lazyWithPreload } = await modulosDoApp();
    const Aba = lazyWithPreload(async () => {
      throw new TypeError("Failed to fetch dynamically imported module: x");
    });
    await act(async () => {
      raiz.render(
        <LocalErrorBoundary variante="cliente">
          <Suspense fallback={<div>carregando</div>}>
            <Aba />
          </Suspense>
        </LocalErrorBoundary>,
      );
    });
    await descarregar();
    expect(hospedeiro.textContent).toContain(TELA_NAO_BAIXOU);
    expect(hospedeiro.textContent).not.toContain("Algo deu errado nesta tela");
  });
});

// Decisao do socio (26/11/2026): com a rede MUDA (onLine=true, mas nada
// responde) a tela que nao baixou dizia "Use o botao Tentar de novo" ate a
// cliente tocar. Agora ela testa a internet sozinha (o mesmo /version.json do
// botao) assim que aparece, e so troca a frase se ninguem mexeu nela.
describe("tela que nao baixou testa a internet sozinha, sem esperar toque", () => {
  function sondaQueEspera() {
    const pendentes: ((r: Response | Error) => void)[] = [];
    const fetchFalso = vi.fn(
      () =>
        new Promise<Response>((resolve, reject) => {
          pendentes.push((r) => (r instanceof Error ? reject(r) : resolve(r)));
        }),
    );
    vi.stubGlobal("fetch", fetchFalso);
    return { fetchFalso, pendentes };
  }
  const versaoValida = () =>
    new Response(JSON.stringify({ version: "1.0.0-x" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });

  it("(a) version.json nao responde: 'Verifique sua conexao' aparece sem nenhum toque", async () => {
    definirOnLine(true);
    instalarSondaDeRede(false);

    await montarPagina();

    expect(hospedeiro.textContent).toContain(TELA_NAO_BAIXOU);
    expect(hospedeiro.textContent).toContain(FRASE_DE_REDE);
    expect(hospedeiro.textContent).not.toContain(FRASE_PRIMEIRA_VEZ);
    // So avisou: nao recarregou nem gastou a guarda de laco.
    expect(reloadEspiao).not.toHaveBeenCalled();
    expect(recargasGastas()).toBe(0);
    expect(botaoPorTexto("Tentar de novo")?.disabled).toBe(false);
  });

  it("(a') version.json pendurado ate o prazo da sonda: tambem vira 'Verifique sua conexao'", async () => {
    definirOnLine(true);
    // Conecta e nunca responde: so o prazo da sonda (abort) encerra.
    const { PRAZO_SONDA_DE_REDE_MS } = await import("@/lib/recuperacao-chunk");
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init: { signal: AbortSignal }) =>
          new Promise<Response>((_resolve, reject) => {
            init.signal.addEventListener("abort", () =>
              reject(new DOMException("aborted", "AbortError")),
            );
          }),
      ),
    );

    await montarPagina();
    expect(hospedeiro.textContent).toContain(FRASE_PRIMEIRA_VEZ);

    await act(async () => {
      vi.advanceTimersByTime(PRAZO_SONDA_DE_REDE_MS);
    });
    await descarregar();

    expect(hospedeiro.textContent).toContain(FRASE_DE_REDE);
  });

  it("(b) version.json responde com versao valida: continua 'Use o botao Tentar de novo'", async () => {
    definirOnLine(true);
    instalarSondaDeRede(true);

    await montarPagina();

    // A sonda rodou de fato (sem isto, a frase igual nao provaria nada).
    expect(fetch).toHaveBeenCalledWith(
      "/version.json",
      expect.objectContaining({ cache: "no-store" }),
    );
    expect(hospedeiro.textContent).toContain(FRASE_PRIMEIRA_VEZ);
    expect(hospedeiro.textContent).not.toContain(FRASE_DE_REDE);
    expect(reloadEspiao).not.toHaveBeenCalled();
  });

  it("onLine=false: nao testa a rede (a frase ja fala da conexao)", async () => {
    definirOnLine(false);
    instalarSondaDeRede(true);

    await montarPagina();

    expect(fetch).not.toHaveBeenCalled();
    expect(hospedeiro.textContent).toContain(FRASE_DE_REDE);
  });

  it("a cliente tocou antes da sonda voltar: a resposta atrasada nao troca a frase do toque", async () => {
    definirOnLine(true);
    const { fetchFalso, pendentes } = sondaQueEspera();
    await montarPagina();
    expect(fetchFalso).toHaveBeenCalledTimes(1);

    // O toque faz a propria sonda; esta responde com rede boa -> recarrega,
    // a pagina nao sai (aviso do navegador cancelado) e vira "ainda carregando".
    await tocarEmTentarDeNovo();
    expect(fetchFalso).toHaveBeenCalledTimes(2);
    pendentes[1]?.(versaoValida());
    await descarregar();
    await act(async () => {
      vi.advanceTimersByTime(PRAZO_DA_PAGINA_SAIR_MS);
    });
    await descarregar();
    expect(reloadEspiao).toHaveBeenCalledTimes(1);
    expect(hospedeiro.textContent).toContain(FRASE_AINDA_CARREGANDO);

    // Agora a sonda de quando a tela apareceu volta falhando: ignorada.
    pendentes[0]?.(new TypeError("Failed to fetch"));
    await descarregar();

    expect(hospedeiro.textContent).toContain(FRASE_AINDA_CARREGANDO);
    expect(hospedeiro.textContent).not.toContain(FRASE_DE_REDE);
  });

  it("a tela saiu antes da sonda voltar: a resposta atrasada nao faz nada (nem erro)", async () => {
    definirOnLine(true);
    const { pendentes } = sondaQueEspera();
    await montarPagina();

    await act(async () => {
      raiz.unmount();
    });
    pendentes[0]?.(new TypeError("Failed to fetch"));
    await descarregar();

    expect(hospedeiro.textContent).toBe("");
    expect(console.error).not.toHaveBeenCalledWith(
      expect.stringMatching(/unmounted|Can't perform a React state update/),
      expect.anything(),
    );
    // O afterEach desmonta de novo: uma raiz nova evita desmontar duas vezes.
    raiz = createRoot(hospedeiro);
  });

  it("falha que NAO e de chunk nao testa a rede", async () => {
    definirOnLine(true);
    instalarSondaDeRede(false);
    const { LocalErrorBoundary } = await modulosDoApp();
    function Quebrada(): never {
      throw new Error("cannot read properties of undefined");
    }
    await act(async () => {
      raiz.render(
        <LocalErrorBoundary variante="cliente">
          <Quebrada />
        </LocalErrorBoundary>,
      );
    });
    await descarregar();

    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("reservarRecargaDeAbaQueFalhou - a guarda de laco", () => {
  beforeEach(() => {
    vi.stubGlobal("sessionStorage", criarStorage());
  });

  it("libera os toques 1 e 2 e recusa o seguinte dentro da janela", () => {
    const t0 = 1_000_000;
    expect(reservarRecargaDeAbaQueFalhou(t0)).toBe(1);
    expect(reservarRecargaDeAbaQueFalhou(t0 + 1000)).toBe(2);
    expect(reservarRecargaDeAbaQueFalhou(t0 + 2000)).toBeNull();
  });

  it("passada a janela, volta a liberar do toque 1", () => {
    const t0 = 1_000_000;
    reservarRecargaDeAbaQueFalhou(t0);
    reservarRecargaDeAbaQueFalhou(t0 + 1);
    expect(reservarRecargaDeAbaQueFalhou(t0 + 2)).toBeNull();

    expect(
      reservarRecargaDeAbaQueFalhou(t0 + JANELA_RECARGAS_DE_ABA_QUE_FALHOU_MS),
    ).toBe(1);
  });

  it("storage quebrado falha fechado (sem recarga que nao da para contar)", () => {
    vi.stubGlobal("sessionStorage", {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("SecurityError");
      },
    });

    expect(reservarRecargaDeAbaQueFalhou(1_000_000)).toBeNull();
  });
});
