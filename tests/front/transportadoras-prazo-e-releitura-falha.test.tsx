// @vitest-environment jsdom
//
// Defeito 4 (TransportadorasCard):
// 1. `testarProvedor` (`test_credentials`) e `salvarProvedor` (`save_credentials`)
//    precisam de prazo em rede pendurada para não travar a transportadora.
// 2. Quando `save_credentials` grava com sucesso mas `carregar(provider)` falha
//    na releitura, o cartão não pode ficar preso em "Salvando…" nem exibir
//    "Chave digitada — falta salvar".
import { PRAZO_DE_SALVAR_TRANSPORTADORAS_MS } from "@/components/admin/settings/TransportadorasCard";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => {
      throw new Error("a seção não pode ler o banco direto");
    },
    functions: {
      invoke: (...args: unknown[]) => invoke(...(args as [any, any])),
    },
  },
}));
// A constante importada no topo carrega o cartão antes do mock do apoio: o
// dublê da folha precisa estar aqui.
vi.mock("@/components/admin/primitivos/FolhaDoPainel", () => ({
  FolhaDoPainel: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));
vi.mock("@/lib/revisao-do-frete", () => ({
  descartarCacheDeFreteDoNavegador: () => {},
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const CONFIG_INICIAL = {
  success: true,
  modo: "multi",
  ligados: ["melhor_envio"],
  provedores: {
    melhor_envio: {
      tem_chave: true,
      sandbox: false,
      servicos: null,
      contato_email: "contato@exemplo.com",
    },
    superfrete: {
      tem_chave: false,
      sandbox: false,
      servicos: null,
      contato_email: null,
    },
    frenet: { tem_chave: true, sandbox: false, servicos: null },
  },
};

describe("TransportadorasSection — prazo em testar/salvar e destrave quando releitura falha", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function assentar() {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  }

  // A carga usa import dinâmico, que o relógio falso não espera: monta no
  // relógio de verdade e só então o troca, antes de qualquer toque.
  async function montar() {
    const { TransportadorasSection } = await import(
      "./apoio/transportadoras-isoladas"
    );
    await act(async () => {
      raiz.render(<TransportadorasSection />);
    });
    for (let i = 0; i < 100 && camposToken().length < 3; i++) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });
    }
    expect(camposToken()).toHaveLength(3);
    vi.useFakeTimers();
  }

  function botoes(re: RegExp): HTMLButtonElement[] {
    return [...hospedeiro.querySelectorAll("button")].filter((b) =>
      re.test(b.textContent?.trim() ?? ""),
    ) as HTMLButtonElement[];
  }

  function camposToken(): HTMLInputElement[] {
    return [
      ...hospedeiro.querySelectorAll('input[aria-label="Chave de acesso"]'),
    ] as HTMLInputElement[];
  }

  async function digitar(campo: HTMLInputElement, valor: string) {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    )?.set;
    await act(async () => {
      setter?.call(campo, valor);
      campo.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  it("testarProvedor pendurado estoura prazo de 30 s, destrava o botão e permite testar de novo", async () => {
    let tentativasTeste = 0;
    invoke.mockImplementation((_nome: string, opcoes: any) => {
      const acao = opcoes?.body?.action;
      if (acao === "ler_configuracao_frete") {
        return Promise.resolve({ data: CONFIG_INICIAL, error: null });
      }
      if (acao === "test_credentials") {
        tentativasTeste += 1;
        if (tentativasTeste === 1) return new Promise<never>(() => {});
        return Promise.resolve({ data: { success: true }, error: null });
      }
      return Promise.resolve({ data: { success: true }, error: null });
    });

    await montar();
    const botaoTestarFrenet = botoes(/^Testar$/)[2];
    await act(async () => {
      botaoTestarFrenet.click();
    });
    expect(botoes(/^Testar$/)[2].disabled).toBe(true);

    // 1 ms antes do prazo: ainda testando.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PRAZO_DE_SALVAR_TRANSPORTADORAS_MS - 1);
    });
    expect(botoes(/^Testar$/)[2].disabled).toBe(true);

    // Ao vencer o prazo: solta o botão e avisa sem travar.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(botoes(/^Testar$/)[2].disabled).toBe(false);
    expect(hospedeiro.textContent).toContain(
      "Não houve resposta do servidor ao testar",
    );

    // Nova tentativa agora passa normalmente.
    await act(async () => {
      botoes(/^Testar$/)[2].click();
    });
    await assentar();
    expect(tentativasTeste).toBe(2);
    expect(toast.success).toHaveBeenCalledWith(
      "Integração de frete validada com sucesso!",
    );
  });

  it("salvarProvedor pendurado estoura prazo de 30 s, destrava 'Salvando…' com aviso honesto e permite tentar de novo", async () => {
    let tentativasSalvar = 0;
    invoke.mockImplementation((_nome: string, opcoes: any) => {
      const acao = opcoes?.body?.action;
      if (acao === "ler_configuracao_frete") {
        return Promise.resolve({ data: CONFIG_INICIAL, error: null });
      }
      if (acao === "save_credentials") {
        tentativasSalvar += 1;
        if (tentativasSalvar === 1) return new Promise<never>(() => {});
        return Promise.resolve({
          data: { success: true, tem_chave: true },
          error: null,
        });
      }
      return Promise.resolve({ data: { success: true }, error: null });
    });

    await montar();
    await digitar(camposToken()[2], "chave-frenet-nova");
    await act(async () => {
      botoes(/^Salvar transportadora$/)[2].click();
    });
    expect(botoes(/^Salvando/)).toHaveLength(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(PRAZO_DE_SALVAR_TRANSPORTADORAS_MS);
    });

    expect(botoes(/^Salvando/)).toHaveLength(0);
    expect(toast.error).toHaveBeenCalledWith(
      "Sem resposta da rede.",
      expect.objectContaining({
        description: expect.stringContaining("Confira se esta transportadora"),
      }),
    );

    // Segunda tentativa funciona.
    await act(async () => {
      botoes(/^Salvar transportadora$/)[2].click();
    });
    await assentar();
    expect(tentativasSalvar).toBe(2);
    expect(toast.success).toHaveBeenCalledWith("Transportadora salva!");
  });

  it("salvarProvedor com sucesso + releitura falhando destrava 'Salvando…' e limpa o rascunho já salvo imediatamente", async () => {
    let leituras = 0;
    invoke.mockImplementation((_nome: string, opcoes: any) => {
      const acao = opcoes?.body?.action;
      if (acao === "ler_configuracao_frete") {
        leituras += 1;
        if (leituras === 1) {
          return Promise.resolve({ data: CONFIG_INICIAL, error: null });
        }
        if (leituras === 2) {
          // Releitura logo após save_credentials falha.
          return Promise.resolve({
            data: null,
            error: { message: "network error" },
          });
        }
        // 3ª leitura ("Tentar de novo") fica pendente para inspecionarmos os
        // cartões enquanto recarrega.
        return new Promise<never>(() => {});
      }
      if (acao === "save_credentials") {
        return Promise.resolve({
          data: { success: true, tem_chave: true },
          error: null,
        });
      }
      return Promise.resolve({ data: { success: true }, error: null });
    });

    await montar();
    await digitar(camposToken()[0], "chave-me-nova");
    await digitar(camposToken()[2], "chave-frenet-rascunho");

    await act(async () => {
      botoes(/^Salvar transportadora$/)[0].click();
    });
    await assentar();
    expect(toast.success).toHaveBeenCalledWith("Transportadora salva!");
    expect(hospedeiro.textContent).toContain(
      "Não deu para confirmar as transportadoras agora",
    );

    // Ao clicar em "Tentar de novo", os cartões voltam à tela enquanto a nova
    // leitura corre: o ME já deve estar destravado (sem "Salvando…") e com o
    // token limpo (sem "Chave digitada — falta salvar"), preservando a Frenet.
    await act(async () => {
      botoes(/^Tentar de novo$/)[0].click();
    });
    expect(botoes(/^Salvando/)).toHaveLength(0);
    expect(camposToken()[0].value).toBe("");
    expect(camposToken()[2].value).toBe("chave-frenet-rascunho");
  });
});
