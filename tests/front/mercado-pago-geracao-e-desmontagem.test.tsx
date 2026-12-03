// @vitest-environment jsdom
//
// Risco alto (Pagamentos/MP — MercadoPagoSection, Parte A da spec 5df6525a):
//  - T1: duplo clique síncrono no mesmo tick em "Tentar de novo" dispara 1
//        única chamada "ler"; em falha, libera `lendoRef` para novo retry.
//  - T2: com `erroCarga` ativo, "Salvar chaves" em voo desabilita "Tentar de
//        novo" e bloqueia `ler()` síncrono; ao salvar com sucesso, `erroCarga`
//        é limpo e "Receber pelo app" aparece. (E no sentido inverso: `ler()`
//        em voo no mesmo tick bloqueia `salvar()` sem travar `carregando`.)
//  - T3: unmount durante `ler()` em voo descarta a resposta tardia sem chamar
//        `onPixAlternado`.
//  - T4: unmount durante `reler()` (após `PrazoEsgotado` de "Pausar") descarta
//        a resposta tardia com `pix_ligado: true` sem corromper o pai via
//        `onPixAlternado`.
//  - T5: unmount durante `testarConexao()`, `salvar()` ou `pausarOuRetomar()`:
//        (a) resposta tardia pós-unmount não chama `onPixAlternado` nem
//            `toast.success`;
//        (b) `PrazoEsgotado` pós-unmount não chama `toast.error` nem dispara
//            `reler()` órfão (`vezes("ler")` não sobe);
//        (c) unmount enquanto `erroAmigavel` lê corpo pendurado não dispara
//            `toast.error`.
//  - T6: StrictMode (mount -> cleanup -> remount com 1ª leitura pendurada):
//        a 2ª leitura entra normalmente (não trava em `lendoRef`), a 1ª
//        leitura velha (chegando antes ou depois da 2ª) é descartada por
//        `geracaoRef` e `carregando` só encerra quando a geração ativa termina.
//  - Ref atualizada: trocar `onPixAlternado` enquanto `salvar`/`pausarOuRetomar`
//    está em voo invoca o callback mais recente via `onPixAlternadoRef`.
//
// Valores de chave são FALSOS de propósito; a edge é dublê.
import { StrictMode, act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const PUBLICA_FALSA = "APP_USR-11111111-1111-4111-8111-111111111111";
const TOKEN_FALSO = "token-falso-de-teste-0000";

type Resposta = { data: unknown; error: unknown };

const { invokeFalso, rede, toastSuccess, toastError } = vi.hoisted(() => ({
  invokeFalso: vi.fn(),
  rede: {
    chamadas: [] as string[],
    penduradas: new Set<string>(),
    liberadores: new Map<string, ((r: Resposta) => void)[]>(),
    salvo: {} as Record<string, unknown>,
    respostas: new Map<string, Resposta>(),
  },
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: { functions: { invoke: invokeFalso } },
}));

vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => false,
}));

vi.mock("@/hooks/useDonoDaLoja", () => ({
  useDonoDaLoja: () => ({
    souODono: true,
    carregando: false,
    donoId: "uid-dono-ficticio",
    leituraFalhou: false,
  }),
}));

vi.mock("sonner", () => ({
  toast: {
    info: vi.fn(),
    success: toastSuccess,
    error: toastError,
    warning: vi.fn(),
    loading: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

import { MercadoPagoSection } from "@/components/admin/settings/MercadoPagoSection";

const CONFIGURADO = {
  configurado: true,
  public_key: PUBLICA_FALSA,
  mascara_token: "••••0000",
  mascara_webhook: "••••1111",
  ultimo_teste: {
    quando: "2026-12-01T10:00:00.000Z",
    conectado: true,
    mensagem: "Conectado!",
    ambiente: "producao",
    conta: "Loja Teste",
  },
  atualizado_em: "2026-12-01T10:00:00.000Z",
  pix_ligado: true,
  public_key_na_loja: true,
  faltando: [] as string[],
  pausado: false,
};

const DEPOIS_DO_PRAZO_MS = 21_000;

describe("MercadoPagoSection — geração, desmontagem, trava de leitura e StrictMode", () => {
  let raiz: Root | null;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    rede.chamadas.length = 0;
    rede.penduradas.clear();
    rede.liberadores.clear();
    rede.salvo = { ...CONFIGURADO };
    rede.respostas.clear();

    invokeFalso.mockImplementation(
      (_nome: string, { body }: { body?: { acao?: string } }) => {
        const acao = String(body?.acao ?? "");
        rede.chamadas.push(acao);
        if (rede.penduradas.has(acao)) {
          return new Promise<Resposta>((resolve) => {
            const fila = rede.liberadores.get(acao) ?? [];
            fila.push(resolve);
            rede.liberadores.set(acao, fila);
          });
        }
        const fixa = rede.respostas.get(acao);
        if (fixa) return Promise.resolve(fixa);
        if (acao === "ler" || acao === "salvar") {
          return Promise.resolve({ data: rede.salvo, error: null });
        }
        if (acao === "testar") {
          return Promise.resolve({
            data: {
              conectado: true,
              mensagem: "Conectado!",
              ambiente: "producao",
              conta: "Loja Teste",
              pix_ligado: true,
              public_key_na_loja: true,
              pausado: false,
              faltando: [],
            },
            error: null,
          });
        }
        if (acao === "desligar_pix") {
          return Promise.resolve({
            data: { pix_ligado: false, pausado: true, faltando: [] },
            error: null,
          });
        }
        if (acao === "ligar_pix") {
          return Promise.resolve({
            data: {
              pix_ligado: true,
              public_key_na_loja: true,
              pausado: false,
              faltando: [],
            },
            error: null,
          });
        }
        return Promise.resolve({ data: null, error: null });
      },
    );

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(async () => {
    if (raiz) {
      const atual = raiz;
      raiz = null;
      await act(async () => {
        atual.unmount();
      });
    }
    hospedeiro.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function assentar() {
    await act(async () => {
      if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(10);
      else await new Promise((r) => setTimeout(r, 10));
    });
  }

  async function avancar(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  async function desmontar() {
    if (!raiz) return;
    const atual = raiz;
    raiz = null;
    await act(async () => {
      atual.unmount();
    });
  }

  async function montar(props?: {
    abrirChavesGatilho?: number;
    onPixAlternado?: (ligado: boolean, chaveNaLoja?: boolean) => void;
    strictMode?: boolean;
  }) {
    const elemento = (
      <MercadoPagoSection
        abrirChavesGatilho={props?.abrirChavesGatilho ?? 0}
        onPixAlternado={props?.onPixAlternado}
      />
    );
    await act(async () => {
      raiz?.render(
        props?.strictMode ? <StrictMode>{elemento}</StrictMode> : elemento,
      );
    });
    await assentar();
  }

  function digitar(id: string, valor: string) {
    const el = document.getElementById(id) as HTMLInputElement | null;
    if (!el) throw new Error(`Input "${id}" não está na tela.`);
    const setter = Object.getOwnPropertyDescriptor(
      globalThis.HTMLInputElement.prototype,
      "value",
    )?.set;
    setter?.call(el, valor);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function botao(texto: string): HTMLButtonElement {
    const achado = [...hospedeiro.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === texto,
    );
    if (!achado) throw new Error(`Botão "${texto}" não encontrado.`);
    return achado;
  }

  function temBotao(texto: string): boolean {
    return [...hospedeiro.querySelectorAll("button")].some(
      (b) => b.textContent?.trim() === texto,
    );
  }

  const vezes = (acao: string) =>
    rede.chamadas.filter((c) => c === acao).length;

  async function liberarTodas(acao: string, resposta: Resposta) {
    await act(async () => {
      const fila = rede.liberadores.get(acao) ?? [];
      rede.liberadores.set(acao, []);
      for (const resolve of fila) resolve(resposta);
    });
    await assentar();
  }

  async function liberarIndice(
    acao: string,
    indice: number,
    resposta: Resposta,
  ) {
    const fila = rede.liberadores.get(acao) ?? [];
    const resolve = fila.at(indice);
    if (!resolve) {
      throw new Error(`Liberador #${indice} de "${acao}" não encontrado.`);
    }
    await act(async () => {
      resolve(resposta);
    });
    await assentar();
  }

  it("T1 — duplo clique síncrono no mesmo tick em Tentar de novo dispara 1 única chamada ler e libera após falha", async () => {
    rede.respostas.set("ler", {
      data: null,
      error: new Error("falha inicial"),
    });
    await montar();

    expect(vezes("ler")).toBe(1);
    expect(temBotao("Tentar de novo")).toBe(true);

    rede.respostas.delete("ler");
    rede.penduradas.add("ler");

    const btnTentar = botao("Tentar de novo");
    await act(async () => {
      btnTentar.click();
      btnTentar.click();
    });

    expect(vezes("ler")).toBe(2);

    // Se o retry falhar, `lendoRef` precisa soltar no finally para permitir nova tentativa.
    await liberarTodas("ler", {
      data: null,
      error: new Error("falha no retry"),
    });
    expect(temBotao("Tentar de novo")).toBe(true);
    expect(botao("Tentar de novo").disabled).toBe(false);

    // Nova tentativa após falha funciona normalmente.
    rede.penduradas.delete("ler");
    await act(async () => {
      botao("Tentar de novo").click();
    });
    await assentar();

    expect(vezes("ler")).toBe(3);
    expect(temBotao("Tentar de novo")).toBe(false);
    expect(hospedeiro.textContent).toContain("Receber pelo app");
  });

  it("T2 — com erroCarga ativo, Salvar chaves em voo desabilita Tentar de novo, bloqueia ler síncrono e limpa erroCarga ao concluir", async () => {
    const eco = vi.fn();
    rede.respostas.set("ler", {
      data: null,
      error: new Error("falha na carga inicial"),
    });
    await montar({ abrirChavesGatilho: 1, onPixAlternado: eco });

    expect(temBotao("Tentar de novo")).toBe(true);
    expect(hospedeiro.textContent).not.toContain("Receber pelo app");
    expect(vezes("ler")).toBe(1);

    await act(async () => {
      digitar("mp-public-key", PUBLICA_FALSA);
      digitar("mp-access-token", TOKEN_FALSO);
    });

    rede.respostas.delete("ler");
    rede.penduradas.add("salvar");

    const btnSalvar = botao("Salvar chaves");
    const btnTentar = botao("Tentar de novo");
    await act(async () => {
      btnSalvar.click();
      btnTentar.click();
    });

    expect(vezes("salvar")).toBe(1);
    expect(vezes("ler")).toBe(1);
    expect(botao("Tentar de novo").disabled).toBe(true);

    await liberarTodas("salvar", { data: { ...CONFIGURADO }, error: null });

    expect(temBotao("Tentar de novo")).toBe(false);
    expect(hospedeiro.textContent).toContain("Receber pelo app");
    expect(temBotao("Pausar")).toBe(true);
    expect(eco).toHaveBeenCalledWith(true, true);
  });

  it("T2b — com erroCarga ativo, Tentar de novo + Salvar chaves no mesmo tick bloqueia salvar sem travar carregando", async () => {
    rede.respostas.set("ler", {
      data: null,
      error: new Error("falha na carga inicial"),
    });
    await montar({ abrirChavesGatilho: 1 });

    await act(async () => {
      digitar("mp-public-key", PUBLICA_FALSA);
      digitar("mp-access-token", TOKEN_FALSO);
    });

    rede.respostas.delete("ler");
    rede.penduradas.add("ler");

    const btnTentar = botao("Tentar de novo");
    const btnSalvar = botao("Salvar chaves");
    await act(async () => {
      btnTentar.click();
      btnSalvar.click();
    });

    expect(vezes("ler")).toBe(2);
    expect(vezes("salvar")).toBe(0);

    await liberarTodas("ler", { data: { ...CONFIGURADO }, error: null });

    expect(hospedeiro.textContent).not.toContain("Lendo as chaves salvas");
    expect(hospedeiro.textContent).toContain("Receber pelo app");
  });

  it("T3 — unmount durante ler() em voo descarta resposta tardia e não chama onPixAlternado", async () => {
    const eco = vi.fn();
    rede.penduradas.add("ler");

    await montar({ onPixAlternado: eco });
    expect(vezes("ler")).toBe(1);
    expect(eco).not.toHaveBeenCalled();

    await desmontar();

    await liberarTodas("ler", {
      data: { ...CONFIGURADO, pix_ligado: true, public_key_na_loja: true },
      error: null,
    });

    expect(eco).not.toHaveBeenCalled();
  });

  it("T4 — unmount durante reler() pós-PrazoEsgotado de Pausar não chama onPixAlternado com retrato antigo", async () => {
    vi.useFakeTimers();
    const eco = vi.fn();

    await montar({ onPixAlternado: eco });
    eco.mockClear();

    rede.penduradas.add("desligar_pix");
    await act(async () => {
      botao("Pausar").click();
    });
    await avancar(10);

    // Quando Pausar estourar o prazo, `reler()` vai disparar e ficar pendente.
    rede.penduradas.add("ler");
    const leiturasAntes = vezes("ler");
    await avancar(DEPOIS_DO_PRAZO_MS);

    expect(vezes("ler")).toBe(leiturasAntes + 1);
    expect(eco).not.toHaveBeenCalled();

    // Lojista recolhe a seção enquanto `reler()` ainda está em voo.
    await desmontar();

    // A releitura órfã volta depois com `pix_ligado: true`: não pode corromper o pai.
    await liberarTodas("ler", {
      data: { ...CONFIGURADO, pix_ligado: true, public_key_na_loja: true },
      error: null,
    });

    expect(eco).not.toHaveBeenCalled();
  });

  it("T5a — unmount durante salvar(), testarConexao() ou pausarOuRetomar() descarta resposta tardia sem chamar onPixAlternado nem toast.success", async () => {
    // 1) salvar()
    const ecoSalvar = vi.fn();
    await montar({ abrirChavesGatilho: 1, onPixAlternado: ecoSalvar });
    ecoSalvar.mockClear();
    toastSuccess.mockClear();

    rede.penduradas.add("salvar");
    await act(async () => {
      botao("Salvar chaves").click();
    });
    await desmontar();

    await liberarTodas("salvar", {
      data: { ...CONFIGURADO, pix_ligado: true, public_key_na_loja: true },
      error: null,
    });

    expect(ecoSalvar).not.toHaveBeenCalled();
    expect(toastSuccess).not.toHaveBeenCalled();

    // 2) testarConexao()
    rede.penduradas.clear();
    hospedeiro.remove();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);

    const ecoTestar = vi.fn();
    await montar({ abrirChavesGatilho: 1, onPixAlternado: ecoTestar });
    ecoTestar.mockClear();

    rede.penduradas.add("testar");
    await act(async () => {
      botao("Testar conexão").click();
    });
    await desmontar();

    await liberarTodas("testar", {
      data: {
        conectado: true,
        mensagem: "Conectado!",
        ambiente: "producao",
        conta: "Loja Teste",
        pix_ligado: true,
        public_key_na_loja: true,
        pausado: false,
        faltando: [],
      },
      error: null,
    });

    expect(ecoTestar).not.toHaveBeenCalled();

    // 3) pausarOuRetomar()
    rede.penduradas.clear();
    hospedeiro.remove();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);

    const ecoPausar = vi.fn();
    await montar({ onPixAlternado: ecoPausar });
    ecoPausar.mockClear();

    rede.penduradas.add("desligar_pix");
    await act(async () => {
      botao("Pausar").click();
    });
    await desmontar();

    await liberarTodas("desligar_pix", {
      data: {
        pix_ligado: false,
        public_key_na_loja: true,
        pausado: true,
        faltando: [],
      },
      error: null,
    });

    expect(ecoPausar).not.toHaveBeenCalled();
  });

  it("T5b — PrazoEsgotado após unmount em testarConexao(), salvar() e pausarOuRetomar() não chama toast.error nem dispara reler() órfão", async () => {
    vi.useFakeTimers();

    // 1) testarConexao()
    await montar({ abrirChavesGatilho: 1 });
    const leiturasAntesTestar = vezes("ler");
    rede.penduradas.add("testar");

    await act(async () => {
      botao("Testar conexão").click();
    });
    await desmontar();
    await avancar(DEPOIS_DO_PRAZO_MS);

    expect(toastError).not.toHaveBeenCalled();
    expect(vezes("ler")).toBe(leiturasAntesTestar);

    // 2) salvar()
    rede.penduradas.clear();
    hospedeiro.remove();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);

    await montar({ abrirChavesGatilho: 1 });
    const leiturasAntesSalvar = vezes("ler");
    rede.penduradas.add("salvar");

    await act(async () => {
      botao("Salvar chaves").click();
    });
    await desmontar();
    await avancar(DEPOIS_DO_PRAZO_MS);

    expect(toastError).not.toHaveBeenCalled();
    expect(vezes("ler")).toBe(leiturasAntesSalvar);

    // 3) pausarOuRetomar()
    rede.penduradas.clear();
    hospedeiro.remove();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);

    await montar();
    const leiturasAntesPausar = vezes("ler");
    rede.penduradas.add("desligar_pix");

    await act(async () => {
      botao("Pausar").click();
    });
    await desmontar();
    await avancar(DEPOIS_DO_PRAZO_MS);

    expect(toastError).not.toHaveBeenCalled();
    expect(vezes("ler")).toBe(leiturasAntesPausar);
  });

  it("T5c — unmount enquanto erroAmigavel lê corpo de erro pendurado em salvar() não chama toast.error ao resolver", async () => {
    await montar({ abrirChavesGatilho: 1 });

    let liberarCorpo: ((v: unknown) => void) | null = null;
    const resposta = new Response(null, { status: 500 });
    const copia = new Response(null, { status: 500 });
    vi.spyOn(copia, "json").mockImplementation(
      () =>
        new Promise((resolve) => {
          liberarCorpo = resolve;
        }),
    );
    vi.spyOn(resposta, "clone").mockReturnValue(copia);

    rede.respostas.set("salvar", {
      data: null,
      error: { name: "FunctionsHttpError", context: resposta },
    });

    await act(async () => {
      botao("Salvar chaves").click();
    });
    await assentar();

    expect(liberarCorpo).not.toBeNull();
    expect(toastError).not.toHaveBeenCalled();

    await desmontar();

    await act(async () => {
      liberarCorpo?.({ erro: "Mensagem da edge pós-unmount" });
    });
    await assentar();

    expect(toastError).not.toHaveBeenCalled();
  });

  it("T6 — StrictMode (mount -> cleanup -> remount com 1ª leitura pendurada): 2ª leitura entra e 1ª leitura velha é descartada", async () => {
    const eco = vi.fn();
    rede.penduradas.add("ler");

    await montar({ onPixAlternado: eco, strictMode: true });

    // StrictMode desmontou e remontou: cleanup liberou `lendoRef` e a 2ª leitura entrou.
    expect(vezes("ler")).toBe(2);
    expect(hospedeiro.textContent).toContain("Lendo as chaves salvas");

    // 2ª leitura (geração ativa) resolve com estado PAUSADO.
    await liberarIndice("ler", 1, {
      data: {
        ...CONFIGURADO,
        pix_ligado: false,
        public_key_na_loja: true,
        pausado: true,
      },
      error: null,
    });

    expect(hospedeiro.textContent).not.toContain("Lendo as chaves salvas");
    expect(temBotao("Retomar")).toBe(true);
    expect(eco).toHaveBeenCalledTimes(1);
    expect(eco).toHaveBeenCalledWith(false, true);

    eco.mockClear();

    // 1ª leitura (geração anterior do StrictMode) chega depois com retrato velho ("ligado").
    await liberarIndice("ler", 0, {
      data: {
        ...CONFIGURADO,
        pix_ligado: true,
        public_key_na_loja: true,
        pausado: false,
      },
      error: null,
    });

    expect(temBotao("Retomar")).toBe(true);
    expect(temBotao("Pausar")).toBe(false);
    expect(eco).not.toHaveBeenCalled();
  });

  it("T6b — StrictMode: se a 1ª leitura velha resolver ANTES da 2ª, ela não apaga carregando nem chama onPixAlternado", async () => {
    const eco = vi.fn();
    rede.penduradas.add("ler");

    await montar({ onPixAlternado: eco, strictMode: true });
    expect(vezes("ler")).toBe(2);

    // 1ª leitura velha resolve primeiro: descartada sem desligar `carregando` nem `lendoRef`.
    await liberarIndice("ler", 0, {
      data: { ...CONFIGURADO, pix_ligado: true, pausado: false },
      error: null,
    });

    expect(hospedeiro.textContent).toContain("Lendo as chaves salvas");
    expect(eco).not.toHaveBeenCalled();

    // 2ª leitura (ativa) resolve depois e conclui a carga.
    await liberarIndice("ler", 1, {
      data: { ...CONFIGURADO, pix_ligado: false, pausado: true },
      error: null,
    });

    expect(hospedeiro.textContent).not.toContain("Lendo as chaves salvas");
    expect(temBotao("Retomar")).toBe(true);
    expect(eco).toHaveBeenCalledTimes(1);
    expect(eco).toHaveBeenCalledWith(false, true);
  });

  it("usa onPixAlternadoRef mais recente quando o prop muda durante salvar() em voo", async () => {
    const ecoAntigo = vi.fn();
    const ecoNovo = vi.fn();

    await montar({ abrirChavesGatilho: 1, onPixAlternado: ecoAntigo });
    ecoAntigo.mockClear();

    rede.penduradas.add("salvar");
    await act(async () => {
      botao("Salvar chaves").click();
    });

    await act(async () => {
      raiz?.render(
        <MercadoPagoSection abrirChavesGatilho={1} onPixAlternado={ecoNovo} />,
      );
    });

    await liberarTodas("salvar", {
      data: { ...CONFIGURADO, pix_ligado: true, public_key_na_loja: true },
      error: null,
    });

    expect(ecoAntigo).not.toHaveBeenCalled();
    expect(ecoNovo).toHaveBeenCalledWith(true, true);
  });
});
