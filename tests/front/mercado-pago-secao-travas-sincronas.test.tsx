// @vitest-environment jsdom
//
// Blindagem L12 — trava síncrona (`operacaoEmVooRef`) e exclusão mútua entre
// `salvar`, `testarConexao`, `pausarOuRetomar` e `pedirPausa` em
// `MercadoPagoSection`:
//  - duplo clique síncrono no mesmo tick dispara 1 única chamada à edge;
//  - exclusão mútua `salvar` x `testarConexao` (mesmo tick e `disabled` em voo);
//  - `pedirPausa` respeita operação em voo mesmo com `transportadoraVende`;
//  - validações síncronas inválidas em `salvar` não travam `operacaoEmVooRef`;
//  - erro de rede/servidor e `PrazoEsgotado` sempre liberam `operacaoEmVooRef`
//    no `finally`.
//
// Valores de chave são FALSOS de propósito; a edge é dublê.
import { act } from "react";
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

describe("MercadoPagoSection — travas síncronas e exclusão mútua", () => {
  let raiz: Root;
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
        if (acao === "ler") {
          return Promise.resolve({ data: rede.salvo, error: null });
        }
        if (acao === "salvar") {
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
    await act(async () => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.useRealTimers();
  });

  async function assentar() {
    await act(async () => {
      if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(10);
      else await new Promise((r) => setTimeout(r, 10));
    });
  }

  async function montar(props?: { transportadoraVende?: boolean }) {
    await act(async () => {
      raiz.render(
        <MercadoPagoSection
          abrirChavesGatilho={1}
          transportadoraVende={props?.transportadoraVende ?? false}
        />,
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

  it("duplo clique síncrono em Salvar chaves dispara 1 única chamada e libera no finally", async () => {
    await montar();
    rede.penduradas.add("salvar");

    const btnSalvar = botao("Salvar chaves");
    await act(async () => {
      btnSalvar.click();
      btnSalvar.click();
    });

    expect(vezes("salvar")).toBe(1);
    expect(botao("Salvar chaves").disabled).toBe(true);

    await liberarTodas("salvar", { data: { ...CONFIGURADO }, error: null });

    expect(botao("Salvar chaves").disabled).toBe(false);

    // Após o finally, nova gravação funciona.
    rede.penduradas.delete("salvar");
    await act(async () => {
      botao("Salvar chaves").click();
    });
    await assentar();

    expect(vezes("salvar")).toBe(2);
  });

  it("duplo clique síncrono em Testar conexão dispara 1 única chamada e libera no finally", async () => {
    await montar();
    rede.penduradas.add("testar");

    const btnTestar = botao("Testar conexão");
    await act(async () => {
      btnTestar.click();
      btnTestar.click();
    });

    expect(vezes("testar")).toBe(1);
    expect(botao("Testar conexão").disabled).toBe(true);

    await liberarTodas("testar", {
      data: {
        conectado: true,
        mensagem: "Conectado!",
        pix_ligado: true,
        public_key_na_loja: true,
        pausado: false,
        faltando: [],
      },
      error: null,
    });

    expect(botao("Testar conexão").disabled).toBe(false);

    rede.penduradas.delete("testar");
    await act(async () => {
      botao("Testar conexão").click();
    });
    await assentar();

    expect(vezes("testar")).toBe(2);
  });

  it("duplo clique síncrono em Pausar e em Retomar dispara 1 única chamada cada", async () => {
    await montar();
    rede.penduradas.add("desligar_pix");

    const btnPausar = botao("Pausar");
    await act(async () => {
      btnPausar.click();
      btnPausar.click();
    });

    expect(vezes("desligar_pix")).toBe(1);

    await liberarTodas("desligar_pix", {
      data: { pix_ligado: false, pausado: true, faltando: [] },
      error: null,
    });

    // Agora o estado está pausado: duplo clique síncrono em Retomar.
    rede.penduradas.add("ligar_pix");
    const btnRetomar = botao("Retomar");
    await act(async () => {
      btnRetomar.click();
      btnRetomar.click();
    });

    expect(vezes("ligar_pix")).toBe(1);

    await liberarTodas("ligar_pix", {
      data: {
        pix_ligado: true,
        public_key_na_loja: true,
        pausado: false,
        faltando: [],
      },
      error: null,
    });

    expect(botao("Pausar").disabled).toBe(false);
  });

  it("exclusão mútua salvar -> testarConexao: bloqueia no mesmo tick e desabilita Testar durante salvar", async () => {
    await montar();
    rede.penduradas.add("salvar");

    await act(async () => {
      botao("Salvar chaves").click();
      botao("Testar conexão").click();
    });

    expect(vezes("salvar")).toBe(1);
    expect(vezes("testar")).toBe(0);
    expect(botao("Testar conexão").disabled).toBe(true);

    await liberarTodas("salvar", { data: { ...CONFIGURADO }, error: null });

    expect(botao("Testar conexão").disabled).toBe(false);
    await act(async () => {
      botao("Testar conexão").click();
    });
    await assentar();
    expect(vezes("testar")).toBe(1);
  });

  it("exclusão mútua testarConexao -> salvar: bloqueia no mesmo tick e desabilita Salvar durante testar", async () => {
    await montar();
    rede.penduradas.add("testar");

    await act(async () => {
      botao("Testar conexão").click();
      botao("Salvar chaves").click();
    });

    expect(vezes("testar")).toBe(1);
    expect(vezes("salvar")).toBe(0);
    expect(botao("Salvar chaves").disabled).toBe(true);

    await liberarTodas("testar", {
      data: {
        conectado: true,
        mensagem: "Conectado!",
        pix_ligado: true,
        public_key_na_loja: true,
        pausado: false,
        faltando: [],
      },
      error: null,
    });

    expect(botao("Salvar chaves").disabled).toBe(false);
    await act(async () => {
      botao("Salvar chaves").click();
    });
    await assentar();
    expect(vezes("salvar")).toBe(1);
  });

  it("pedirPausa com transportadoraVende não abre aviso nem dispara pausa enquanto salvar está em voo no mesmo tick", async () => {
    await montar({ transportadoraVende: true });
    rede.penduradas.add("salvar");

    await act(async () => {
      botao("Salvar chaves").click();
      botao("Pausar").click();
    });

    expect(vezes("salvar")).toBe(1);
    expect(vezes("desligar_pix")).toBe(0);
    expect(hospedeiro.textContent).not.toContain("Pausar mesmo assim");

    await liberarTodas("salvar", { data: { ...CONFIGURADO }, error: null });

    // Depois do finally, pedirPausa volta a abrir o aviso normalmente.
    await act(async () => {
      botao("Pausar").click();
    });
    expect(hospedeiro.textContent).toContain("Pausar mesmo assim");
  });

  it("validações síncronas inválidas em salvar não prendem operacaoEmVooRef", async () => {
    rede.salvo = {
      ...CONFIGURADO,
      configurado: false,
      public_key: null,
      mascara_token: null,
      mascara_webhook: null,
      ultimo_teste: null,
      pix_ligado: false,
      public_key_na_loja: false,
      faltando: ["public_key", "access_token", "chave_notificacoes"],
    };
    await montar();

    // 1) Chave pública vazia
    await act(async () => {
      botao("Salvar chaves").click();
    });
    expect(vezes("salvar")).toBe(0);

    // 2) Formato inválido da chave pública
    await act(async () => {
      digitar("mp-public-key", "chave-invalida");
    });
    await act(async () => {
      botao("Salvar chaves").click();
    });
    expect(vezes("salvar")).toBe(0);

    // 3) Chave pública igual ao token secreto
    await act(async () => {
      digitar("mp-public-key", PUBLICA_FALSA);
      digitar("mp-access-token", PUBLICA_FALSA);
    });
    await act(async () => {
      botao("Salvar chaves").click();
    });
    expect(vezes("salvar")).toBe(0);

    // 4) Primeira configuração sem token secreto
    await act(async () => {
      digitar("mp-access-token", "");
    });
    await act(async () => {
      botao("Salvar chaves").click();
    });
    expect(vezes("salvar")).toBe(0);

    // Agora preenche corretamente: operacaoEmVooRef não ficou preso.
    await act(async () => {
      digitar("mp-access-token", TOKEN_FALSO);
    });
    await act(async () => {
      botao("Salvar chaves").click();
    });
    await assentar();

    expect(vezes("salvar")).toBe(1);
    expect(toastSuccess).toHaveBeenCalledTimes(1);
  });

  it("libera operacaoEmVooRef após erro de servidor em salvar, testarConexao e pausarOuRetomar", async () => {
    await montar();

    rede.respostas.set("salvar", { data: null, error: new Error("falha 500") });
    await act(async () => {
      botao("Salvar chaves").click();
    });
    await assentar();
    expect(vezes("salvar")).toBe(1);

    rede.respostas.set("testar", { data: null, error: new Error("falha 500") });
    await act(async () => {
      botao("Testar conexão").click();
    });
    await assentar();
    expect(vezes("testar")).toBe(1);

    rede.respostas.set("desligar_pix", {
      data: null,
      error: new Error("falha 500"),
    });
    await act(async () => {
      botao("Pausar").click();
    });
    await assentar();
    expect(vezes("desligar_pix")).toBe(1);

    // Após os três erros, todas as operações continuam livres para tentar de novo.
    rede.respostas.clear();
    await act(async () => {
      botao("Salvar chaves").click();
    });
    await assentar();
    expect(vezes("salvar")).toBe(2);
  });

  it("libera operacaoEmVooRef após PrazoEsgotado em salvar, testarConexao e pausarOuRetomar", async () => {
    vi.useFakeTimers();
    await montar();

    // 1) salvar estoura o prazo -> solta e permite testarConexao em seguida.
    rede.penduradas.add("salvar");
    await act(async () => {
      botao("Salvar chaves").click();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DEPOIS_DO_PRAZO_MS);
    });
    expect(vezes("salvar")).toBe(1);
    expect(botao("Salvar chaves").disabled).toBe(false);
    expect(botao("Testar conexão").disabled).toBe(false);

    // 2) testarConexao estoura o prazo -> solta e permite Pausar em seguida.
    rede.penduradas.delete("salvar");
    rede.penduradas.add("testar");
    await act(async () => {
      botao("Testar conexão").click();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DEPOIS_DO_PRAZO_MS);
    });
    expect(vezes("testar")).toBe(1);
    expect(botao("Testar conexão").disabled).toBe(false);
    expect(botao("Pausar").disabled).toBe(false);

    // 3) pausarOuRetomar estoura o prazo -> solta e permite nova chamada.
    rede.penduradas.delete("testar");
    rede.penduradas.add("desligar_pix");
    await act(async () => {
      botao("Pausar").click();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DEPOIS_DO_PRAZO_MS);
    });
    expect(vezes("desligar_pix")).toBe(1);
    expect(botao("Pausar").disabled).toBe(false);

    rede.penduradas.delete("desligar_pix");
    await act(async () => {
      botao("Pausar").click();
    });
    await assentar();
    expect(vezes("desligar_pix")).toBe(2);
  });

  it("exclusão mútua pausarOuRetomar -> salvar e testarConexao no mesmo tick", async () => {
    await montar();
    rede.penduradas.add("desligar_pix");

    await act(async () => {
      botao("Pausar").click();
      botao("Salvar chaves").click();
      botao("Testar conexão").click();
    });

    expect(vezes("desligar_pix")).toBe(1);
    expect(vezes("salvar")).toBe(0);
    expect(vezes("testar")).toBe(0);
    expect(botao("Salvar chaves").disabled).toBe(true);
    expect(botao("Testar conexão").disabled).toBe(true);

    await liberarTodas("desligar_pix", {
      data: { pix_ligado: false, pausado: true, faltando: [] },
      error: null,
    });

    expect(botao("Salvar chaves").disabled).toBe(false);
    expect(botao("Testar conexão").disabled).toBe(false);
  });

  it("exclusão mútua testarConexao -> pedirPausa com transportadoraVende e duplo clique em Pausar mesmo assim", async () => {
    await montar({ transportadoraVende: true });
    rede.penduradas.add("testar");

    await act(async () => {
      botao("Testar conexão").click();
      botao("Pausar").click();
    });

    expect(vezes("testar")).toBe(1);
    expect(vezes("desligar_pix")).toBe(0);
    expect(hospedeiro.textContent).not.toContain("Pausar mesmo assim");

    await liberarTodas("testar", {
      data: {
        conectado: true,
        mensagem: "Conectado!",
        pix_ligado: true,
        public_key_na_loja: true,
        pausado: false,
        faltando: [],
      },
      error: null,
    });

    // Abre o aviso de confirmação e dá duplo clique síncrono em "Pausar mesmo assim".
    await act(async () => {
      botao("Pausar").click();
    });
    expect(hospedeiro.textContent).toContain("Pausar mesmo assim");

    rede.penduradas.add("desligar_pix");
    const btnConfirmar = botao("Pausar mesmo assim");
    await act(async () => {
      btnConfirmar.click();
      btnConfirmar.click();
    });

    expect(vezes("desligar_pix")).toBe(1);

    await liberarTodas("desligar_pix", {
      data: { pix_ligado: false, pausado: true, faltando: [] },
      error: null,
    });
    expect(hospedeiro.textContent).toContain("Pausado por você");
  });

  it("durante carregamento inicial (carregando=true), Salvar chaves e Testar conexão ficam desabilitados", async () => {
    rede.penduradas.add("ler");

    await act(async () => {
      raiz.render(<MercadoPagoSection abrirChavesGatilho={1} />);
    });

    expect(botao("Salvar chaves").disabled).toBe(true);
    expect(botao("Testar conexão").disabled).toBe(true);
    await act(async () => {
      botao("Salvar chaves").click();
      botao("Testar conexão").click();
    });
    expect(vezes("salvar")).toBe(0);
    expect(vezes("testar")).toBe(0);

    await liberarTodas("ler", { data: { ...CONFIGURADO }, error: null });

    expect(botao("Salvar chaves").disabled).toBe(false);
    expect(botao("Testar conexão").disabled).toBe(false);
  });
});
