// @vitest-environment jsdom
//
// Risco alto (Pagamentos/MP — MercadoPagoSection):
// 1. `operacaoEmVooRef` compartilhado bloqueia cliques simultâneos no mesmo
//    tick entre `salvar`, `testarConexao` e `pausarOuRetomar` (e `pedirPausa`).
// 2. Botões ficam mutuamente desabilitados durante cada operação ("Testar
//    conexão" durante `salvar`; "Salvar chaves" durante `testarConexao`).
// 3. Early returns de validação (chave vazia, formato inválido, igual ao
//    token, sem token inicial, offline) e falhas/rejeições nunca travam
//    `operacaoEmVooRef`.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const PUBLICA = "APP_USR-11111111-1111-4111-8111-111111111111";
const TOKEN_FALSO = "token-falso-de-teste-0000";

type Resposta = { data: unknown; error: unknown };

const { invokeFalso, rede, isOfflineRef, toastSuccess, toastError } =
  vi.hoisted(() => ({
    invokeFalso: vi.fn(),
    rede: {
      chamadas: [] as { acao: string }[],
      penduradas: new Set<string>(),
      liberadores: new Map<string, ((r: Resposta) => void)[]>(),
      salvo: {} as Record<string, unknown>,
      falharAcao: null as string | null,
    },
    isOfflineRef: { atual: false },
    toastSuccess: vi.fn(),
    toastError: vi.fn(),
  }));

vi.mock("@/lib/supabase", () => ({
  supabase: { functions: { invoke: invokeFalso } },
}));

vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => isOfflineRef.atual,
}));

vi.mock("@/hooks/useDonoDaLoja", () => ({
  useDonoDaLoja: () => ({
    souODono: true,
    carregando: false,
    donoId: "uid-dono-teste",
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

import { MercadoPagoSection } from "@/components/admin/settings/MercadoPagoSection";
import { haptic } from "@/utils/haptic";

const CONFIGURADO = {
  configurado: true,
  public_key: PUBLICA,
  mascara_token: "••••0000",
  mascara_webhook: "••••1111",
  ultimo_teste: {
    quando: "2026-12-02T10:00:00.000Z",
    conectado: true,
    mensagem: "Conectado!",
    ambiente: "producao",
    conta: "Loja Teste",
  },
  atualizado_em: "2026-12-02T10:00:00.000Z",
  pix_ligado: true,
  public_key_na_loja: true,
  faltando: [] as string[],
  pausado: false,
};

function digitar(id: string, valor: string) {
  const el = document.getElementById(id) as HTMLInputElement | null;
  if (!el) throw new Error(`Campo "${id}" não encontrado`);
  const setter = Object.getOwnPropertyDescriptor(
    globalThis.HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(el, valor);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function botao(texto: string): HTMLButtonElement {
  const achado = [...document.body.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === texto,
  );
  if (!achado) throw new Error(`Botão "${texto}" não encontrado`);
  return achado;
}

describe("MercadoPagoSection — exclusão mútua entre salvar, testarConexao e pausarOuRetomar", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    isOfflineRef.atual = false;
    rede.chamadas.length = 0;
    rede.penduradas.clear();
    rede.liberadores.clear();
    rede.salvo = { ...CONFIGURADO };
    rede.falharAcao = null;
    toastSuccess.mockReset();
    toastError.mockReset();
    invokeFalso.mockReset();
    invokeFalso.mockImplementation((_nome: string, { body }: any) => {
      const acao = String(body?.acao);
      rede.chamadas.push({ acao });
      if (rede.falharAcao === acao) {
        return Promise.resolve({
          data: null,
          error: new Error("Falha simulada"),
        });
      }
      if (rede.penduradas.has(acao)) {
        return new Promise<Resposta>((resolve) => {
          const fila = rede.liberadores.get(acao) ?? [];
          fila.push(resolve);
          rede.liberadores.set(acao, fila);
        });
      }
      if (acao === "ler") {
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
            pausado: false,
            faltando: [],
          },
          error: null,
        });
      }
      return Promise.resolve({ data: rede.salvo, error: null });
    });

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(async () => {
    await act(async () => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.restoreAllMocks();
  });

  async function assentar() {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  }

  async function montar(transportadoraVende = false) {
    await act(async () => {
      raiz.render(
        <MercadoPagoSection
          abrirChavesGatilho={1}
          transportadoraVende={transportadoraVende}
        />,
      );
    });
    await assentar();
    rede.chamadas.length = 0;
  }

  function liberarTudo(acao: string, data: unknown = rede.salvo) {
    for (const liberar of rede.liberadores.get(acao) ?? []) {
      liberar({ data, error: null });
    }
    rede.liberadores.delete(acao);
  }

  it("salvar + testarConexao + pausar no mesmo tick dispara apenas salvar e desabilita os outros botões", async () => {
    await montar();
    rede.penduradas.add("salvar");

    const btnSalvar = botao("Salvar chaves");
    const btnTestar = botao("Testar conexão");
    const btnPausar = botao("Pausar");

    await act(async () => {
      btnSalvar.click();
      btnTestar.click();
      btnPausar.click();
    });

    expect(rede.chamadas.map((c) => c.acao)).toEqual(["salvar"]);
    expect(botao("Salvar chaves").disabled).toBe(true);
    expect(botao("Testar conexão").disabled).toBe(true);
    expect(botao("Pausar").disabled).toBe(true);

    await act(async () => {
      liberarTudo("salvar");
    });
    await assentar();

    expect(botao("Salvar chaves").disabled).toBe(false);
    expect(botao("Testar conexão").disabled).toBe(false);
  });

  it("testarConexao + salvar + pausar no mesmo tick dispara apenas testar e desabilita Salvar chaves", async () => {
    await montar();
    rede.penduradas.add("testar");

    const btnTestar = botao("Testar conexão");
    const btnSalvar = botao("Salvar chaves");
    const btnPausar = botao("Pausar");

    await act(async () => {
      btnTestar.click();
      btnSalvar.click();
      btnPausar.click();
    });

    expect(rede.chamadas.map((c) => c.acao)).toEqual(["testar"]);
    expect(botao("Testar conexão").disabled).toBe(true);
    expect(botao("Salvar chaves").disabled).toBe(true);
    expect(botao("Pausar").disabled).toBe(true);

    await act(async () => {
      liberarTudo("testar", {
        conectado: true,
        mensagem: "Conectado!",
        pix_ligado: true,
        pausado: false,
        faltando: [],
      });
    });
    await assentar();

    expect(botao("Salvar chaves").disabled).toBe(false);
  });

  it("pausar + testarConexao + salvar no mesmo tick dispara apenas desligar_pix", async () => {
    await montar();
    rede.penduradas.add("desligar_pix");

    const btnPausar = botao("Pausar");
    const btnTestar = botao("Testar conexão");
    const btnSalvar = botao("Salvar chaves");

    await act(async () => {
      btnPausar.click();
      btnTestar.click();
      btnSalvar.click();
    });

    expect(rede.chamadas.map((c) => c.acao)).toEqual(["desligar_pix"]);

    await act(async () => {
      liberarTudo("desligar_pix", {
        pix_ligado: false,
        pausado: true,
        faltando: [],
      });
    });
    await assentar();
  });

  it("com transportadoraVende, testarConexao + Pausar no mesmo tick não abre diálogo de pausa enquanto testa", async () => {
    await montar(true);
    rede.penduradas.add("testar");

    const btnTestar = botao("Testar conexão");
    const btnPausar = botao("Pausar");

    await act(async () => {
      btnTestar.click();
      btnPausar.click();
    });

    expect(rede.chamadas.map((c) => c.acao)).toEqual(["testar"]);
    expect(
      document.querySelector("[data-aviso-pausar-sem-transportadora]"),
    ).toBeNull();

    await act(async () => {
      liberarTudo("testar", {
        conectado: true,
        mensagem: "Conectado!",
        pix_ligado: true,
        pausado: false,
        faltando: [],
      });
    });
    await assentar();
  });

  it("early returns de validação em salvar não travam operacaoEmVooRef e falha libera no finally", async () => {
    rede.salvo = {
      ...CONFIGURADO,
      configurado: false,
      public_key: null,
      mascara_token: null,
      mascara_webhook: null,
      ultimo_teste: null,
      pix_ligado: false,
      public_key_na_loja: false,
      faltando: ["public_key", "access_token", "chave_notificacoes", "teste"],
    };
    await montar();

    // 1) Chave pública vazia -> early return.
    await act(async () => {
      botao("Salvar chaves").click();
    });
    expect(rede.chamadas).toHaveLength(0);

    // 2) Chave pública igual ao token -> early return.
    await act(async () => {
      digitar("mp-public-key", PUBLICA);
      digitar("mp-access-token", PUBLICA);
    });
    await act(async () => {
      botao("Salvar chaves").click();
    });
    expect(rede.chamadas).toHaveLength(0);

    // 3) Formato inválido -> early return.
    await act(async () => {
      digitar("mp-public-key", "chave-invalida");
      digitar("mp-access-token", "");
    });
    await act(async () => {
      botao("Salvar chaves").click();
    });
    expect(rede.chamadas).toHaveLength(0);

    // 4) Sem chave secreta na primeira vez -> early return.
    await act(async () => {
      digitar("mp-public-key", PUBLICA);
    });
    await act(async () => {
      botao("Salvar chaves").click();
    });
    expect(rede.chamadas).toHaveLength(0);

    // 5) Offline -> early return (via onClick direto) dispara toast e não trava a ref.
    await act(async () => {
      digitar("mp-access-token", TOKEN_FALSO);
    });
    isOfflineRef.atual = true;
    await act(async () => {
      raiz.render(
        <MercadoPagoSection
          abrirChavesGatilho={2}
          transportadoraVende={false}
        />,
      );
    });
    const btnSalvarOffline = botao("Salvar chaves");
    expect(btnSalvarOffline.disabled).toBe(true);
    const propsOffline = Object.entries(btnSalvarOffline).find(([k]) =>
      k.startsWith("__reactProps$"),
    )?.[1] as { onClick?: () => Promise<void> } | undefined;
    await act(async () => {
      await propsOffline?.onClick?.();
    });
    expect(rede.chamadas).toHaveLength(0);
    expect(toastError).toHaveBeenCalledWith(
      "Sem conexão com a internet",
      expect.objectContaining({
        description: "Você precisa estar online para salvar.",
      }),
    );

    // Reabilita online (prop distinta para passar por `React.memo`) e verifica que a ref não travou.
    isOfflineRef.atual = false;
    await act(async () => {
      raiz.render(
        <MercadoPagoSection
          abrirChavesGatilho={3}
          transportadoraVende={false}
        />,
      );
    });

    // 6) Edge falha -> `finally` deve liberar a ref.
    rede.falharAcao = "salvar";
    await act(async () => {
      botao("Salvar chaves").click();
    });
    await assentar();
    expect(rede.chamadas.map((c) => c.acao)).toEqual(["salvar"]);

    // 7) Retry após falha funciona normalmente.
    rede.falharAcao = null;
    rede.salvo = { ...CONFIGURADO };
    await act(async () => {
      botao("Salvar chaves").click();
    });
    await assentar();
    expect(rede.chamadas.map((c) => c.acao)).toEqual(["salvar", "salvar"]);
  });

  it("se haptic lançar em salvar, testarConexao ou pausarOuRetomar, finally libera operacaoEmVooRef e os botões", async () => {
    await montar();

    // 1) haptic.medium lança dentro de salvar -> finally libera trava e botões.
    vi.spyOn(haptic, "medium").mockImplementationOnce(() => {
      throw new Error("haptic falhou no salvar");
    });
    await act(async () => {
      botao("Salvar chaves").click();
    });
    await assentar();
    expect(rede.chamadas).toEqual([]);
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(botao("Salvar chaves").disabled).toBe(false);
    expect(botao("Testar conexão").disabled).toBe(false);
    expect(botao("Pausar").disabled).toBe(false);

    // Tentativa seguinte em salvar funciona normalmente.
    await act(async () => {
      botao("Salvar chaves").click();
    });
    await assentar();
    expect(rede.chamadas.map((c) => c.acao)).toEqual(["salvar"]);

    // 2) haptic.light lança dentro de testarConexao -> finally libera trava e botões.
    vi.spyOn(haptic, "light").mockImplementationOnce(() => {
      throw new Error("haptic falhou no testar");
    });
    await act(async () => {
      botao("Testar conexão").click();
    });
    await assentar();
    expect(rede.chamadas.map((c) => c.acao)).toEqual(["salvar"]);
    expect(botao("Testar conexão").disabled).toBe(false);
    expect(botao("Salvar chaves").disabled).toBe(false);
    expect(botao("Pausar").disabled).toBe(false);

    // Tentativa seguinte em testarConexao funciona normalmente.
    await act(async () => {
      botao("Testar conexão").click();
    });
    await assentar();
    expect(rede.chamadas.map((c) => c.acao)).toEqual(["salvar", "testar"]);

    // 3) haptic.medium lança dentro de pausarOuRetomar -> finally libera trava e botões.
    vi.spyOn(haptic, "medium").mockImplementationOnce(() => {
      throw new Error("haptic falhou no pausar");
    });
    await act(async () => {
      botao("Pausar").click();
    });
    await assentar();
    expect(rede.chamadas.map((c) => c.acao)).toEqual(["salvar", "testar"]);
    expect(botao("Pausar").disabled).toBe(false);
    expect(botao("Salvar chaves").disabled).toBe(false);
    expect(botao("Testar conexão").disabled).toBe(false);

    // Tentativa seguinte em Pausar funciona normalmente.
    await act(async () => {
      botao("Pausar").click();
    });
    await assentar();
    expect(rede.chamadas.map((c) => c.acao)).toEqual([
      "salvar",
      "testar",
      "desligar_pix",
    ]);
  });
});
