// @vitest-environment jsdom
//
// Peça 3 do Trem 9:
// 1. handleCopy armazena o timer de 2.000 ms em ref, cancelando o anterior
//    em cópia consecutiva, no unmount e na troca de cliente (`fetchUserData`).
// 2. confirmRemoveCartItem e confirmClearUserCart têm trava síncrona mútua
//    (`remocaoEmAndamentoRef` / `limpezaEmAndamentoRef`) logo na entrada, e
//    `confirmRemoveCartItem` aguarda `fetchUserData(true)` antes de soltar
//    `remocaoEmAndamentoRef` no `finally`, sem queimar a guarda de `consulta`.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import type { AdminUserDetailView as TipoTelaFicha } from "@/views/admin/AdminUserDetailView";

type Resultado = { data: unknown; error: { message: string } | null };

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  apagar: vi.fn(),
  copiar: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isAdmin: true, user: { id: "admin-1" } }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), loading: vi.fn() },
}));
vi.mock("@/lib/copiar-para-clipboard", () => ({
  copiarParaClipboard: mocks.copiar,
}));
vi.mock("@/utils/haptic", () => ({
  haptic: { light: vi.fn(), medium: vi.fn(), success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: mocks.rpc,
    from: (tabela: string) => {
      if (tabela === "cart_items") {
        return {
          delete: () => {
            const consulta = Object.assign(mocks.apagar(), {
              select: () => consulta,
              eq: () => consulta,
              is: () => consulta,
              in: () => consulta,
            });
            return consulta;
          },
        };
      }
      if (tabela === "vw_produtos_admin") {
        return {
          select: () => ({
            in: () =>
              Promise.resolve({
                data: [
                  {
                    id: "produto-1",
                    nome: "Produto de Prova",
                    preco_venda: 50,
                    estoque: 5,
                    ativo: true,
                    imagens: [],
                    product_variants: [],
                  },
                ],
                error: null,
              }),
          }),
        };
      }
      const vazia = (): unknown =>
        Object.assign(Promise.resolve({ data: [], error: null }), {
          eq: vazia,
          in: vazia,
          is: vazia,
          order: vazia,
          limit: vazia,
          not: vazia,
        });
      return { select: vazia };
    },
  },
}));

class ObservadorMudo {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function adiar() {
  let resolver!: (resultado: Resultado) => void;
  const promessa = new Promise<Resultado>((resolve) => {
    resolver = resolve;
  });
  return { promessa, resolver };
}

const CLIENTE_1 = "00000000-0000-4000-8000-000000000001";
const CLIENTE_2 = "00000000-0000-4000-8000-000000000002";

function criarFicha(userId: string): Resultado {
  return {
    data: {
      profile: {
        id: userId,
        full_name: `Cliente ${userId}`,
        role: "customer",
        created_at: "2026-02-07T00:00:00Z",
        email: `${userId}@fixture.invalid`,
        whatsapp: "11988887777",
      },
      orders: [],
      cart_items: [
        {
          id: "linha-1",
          product_id: "produto-1",
          quantity: 1,
          variant_id: null,
        },
      ],
      addresses: [],
    },
    error: null,
  };
}

describe("AdminUserDetailView — timer de cópia e travas mútuas do carrinho", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let TelaFicha: typeof TipoTelaFicha;

  beforeAll(async () => {
    ({ AdminUserDetailView: TelaFicha } = await import(
      "@/views/admin/AdminUserDetailView"
    ));
  }, 60_000);

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-03T10:00:00Z"));
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    vi.stubGlobal("ResizeObserver", ObservadorMudo);
    vi.stubGlobal("IntersectionObserver", ObservadorMudo);
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    mocks.copiar.mockResolvedValue(true);
    mocks.rpc.mockImplementation((_nome: string, args: { p_user_id: string }) =>
      Promise.resolve(criarFicha(args.p_user_id)),
    );
    mocks.apagar.mockResolvedValue({ data: [{ id: "linha-1" }], error: null });

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function abrirFicha(userId = CLIENTE_1) {
    await act(async () => {
      raiz.render(
        <TelaFicha userId={userId} onBack={vi.fn()} onNavigate={vi.fn()} />,
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  }

  async function abrirAbaCarrinho() {
    const aba = [...hospedeiro.querySelectorAll('[role="tab"]')].find((b) =>
      b.textContent?.includes("Carrinho"),
    );
    if (!aba) throw new Error("Aba Carrinho não encontrada.");
    await act(async () => {
      aba.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          cancelable: true,
          button: 0,
        }),
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  }

  function botaoPorAria(aria: string): HTMLButtonElement {
    const el = hospedeiro.querySelector<HTMLButtonElement>(
      `button[aria-label="${aria}"]`,
    );
    if (!el) throw new Error(`Botão "${aria}" não encontrado.`);
    return el;
  }

  function temCheck(botao: HTMLButtonElement): boolean {
    return botao.querySelector("svg.lucide-check") !== null;
  }

  function clicarLixeira() {
    const lixeira = hospedeiro.querySelector<HTMLButtonElement>(
      'button[title="Remover do Carrinho"]',
    );
    if (!lixeira) throw new Error("Lixeira do item não encontrada.");
    return act(async () => {
      lixeira.click();
    });
  }

  function botaoNoPortal(texto: string): HTMLButtonElement {
    const botoes = [...document.body.querySelectorAll("button")].filter(
      (b) => b.textContent?.trim() === texto && !hospedeiro.contains(b),
    );
    const achado = botoes[0];
    if (!achado) throw new Error(`Botão de diálogo "${texto}" não encontrado.`);
    return achado;
  }

  function clicarBotaoLimparNaPagina() {
    const gatilho = [...hospedeiro.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Limpar Carrinho",
    );
    if (!gatilho)
      throw new Error("Botão Limpar Carrinho da página não achado.");
    return act(async () => {
      gatilho.click();
    });
  }

  it("cópia consecutiva de 2 campos cancela o timer anterior e mantém o check do 2º campo por 2.000 ms", async () => {
    await abrirFicha();

    const btnEmail = botaoPorAria("Copiar e-mail");
    const btnTelefone = botaoPorAria("Copiar telefone");

    await act(async () => {
      btnEmail.click();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(temCheck(btnEmail)).toBe(true);
    expect(temCheck(btnTelefone)).toBe(false);

    // Passam 1.000 ms e a lojista copia outro campo.
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    await act(async () => {
      btnTelefone.click();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(temCheck(btnTelefone)).toBe(true);
    expect(temCheck(btnEmail)).toBe(false);

    // Passam mais 1.000 ms (2.000 ms desde a 1ª cópia): o check do telefone NÃO pode sumir.
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(temCheck(btnTelefone)).toBe(true);

    // Passam mais 1.000 ms (2.000 ms desde a 2ª cópia): agora sim o check limpa.
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(temCheck(btnTelefone)).toBe(false);
  });

  it("unmount limpa o timer pendente de cópia", async () => {
    await abrirFicha();
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
    const clearTimeoutSpy = vi.spyOn(globalThis, "clearTimeout");

    await act(async () => {
      botaoPorAria("Copiar e-mail").click();
      await vi.advanceTimersByTimeAsync(0);
    });
    const idxCopia = setTimeoutSpy.mock.calls.findIndex(
      ([, ms]) => ms === 2000,
    );
    expect(idxCopia).toBeGreaterThanOrEqual(0);
    const idDoTimer = setTimeoutSpy.mock.results.at(idxCopia)?.value;
    clearTimeoutSpy.mockClear();

    act(() => {
      raiz.unmount();
    });
    expect(clearTimeoutSpy).toHaveBeenCalledWith(idDoTimer);
  });

  it("troca de cliente (fetchUserData) cancela o timer pendente de cópia", async () => {
    await abrirFicha(CLIENTE_1);
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
    const clearTimeoutSpy = vi.spyOn(globalThis, "clearTimeout");

    await act(async () => {
      botaoPorAria("Copiar e-mail").click();
      await vi.advanceTimersByTimeAsync(0);
    });
    const idxCopia = setTimeoutSpy.mock.calls.findIndex(
      ([, ms]) => ms === 2000,
    );
    expect(idxCopia).toBeGreaterThanOrEqual(0);
    const idDoTimer = setTimeoutSpy.mock.results.at(idxCopia)?.value;
    expect(temCheck(botaoPorAria("Copiar e-mail"))).toBe(true);
    clearTimeoutSpy.mockClear();

    await abrirFicha(CLIENTE_2);
    expect(clearTimeoutSpy).toHaveBeenCalledWith(idDoTimer);
    expect(temCheck(botaoPorAria("Copiar e-mail"))).toBe(false);
  });

  it("duplo disparo síncrono de confirmRemoveCartItem envia apenas um DELETE", async () => {
    const exclusao = adiar();
    mocks.apagar.mockReturnValue(exclusao.promessa);

    await abrirFicha();
    await abrirAbaCarrinho();
    await clicarLixeira();

    const confirmar = botaoNoPortal("Remover Item");
    await act(async () => {
      confirmar.click();
      confirmar.click();
    });

    expect(mocks.apagar).toHaveBeenCalledTimes(1);

    await act(async () => {
      exclusao.resolver({ data: [{ id: "linha-1" }], error: null });
      await vi.advanceTimersByTimeAsync(0);
    });
  });

  it("exclusão mútua: confirmClearUserCart é bloqueada enquanto confirmRemoveCartItem está em voo", async () => {
    const exclusao = adiar();
    mocks.apagar.mockReturnValue(exclusao.promessa);

    await abrirFicha();
    await abrirAbaCarrinho();
    await clicarLixeira();

    const confirmarRemocao = botaoNoPortal("Remover Item");
    await act(async () => {
      confirmarRemocao.click();
    });
    expect(mocks.apagar).toHaveBeenCalledTimes(1);

    // Enquanto a remoção ainda não respondeu, o diálogo permanece aberto e
    // desabilitado, e o botão "Limpar Carrinho" da página fica bloqueado.
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    expect(botaoNoPortal("Removendo…").disabled).toBe(true);
    expect(botaoNoPortal("Cancelar").disabled).toBe(true);
    const botaoLimpar = [...hospedeiro.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Limpar Carrinho",
    ) as HTMLButtonElement;
    expect(botaoLimpar.disabled).toBe(true);

    await clicarBotaoLimparNaPagina();
    expect(document.body.textContent).not.toContain("Limpar Carrinho?");
    expect(mocks.apagar).toHaveBeenCalledTimes(1);

    await act(async () => {
      exclusao.resolver({ data: [{ id: "linha-1" }], error: null });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it("exclusão mútua: confirmRemoveCartItem é bloqueada enquanto confirmClearUserCart está em voo", async () => {
    const limpeza = adiar();
    mocks.apagar.mockReturnValue(limpeza.promessa);

    await abrirFicha();
    await abrirAbaCarrinho();
    await clicarBotaoLimparNaPagina();

    const confirmarLimpeza = botaoNoPortal("Limpar Carrinho");
    await act(async () => {
      confirmarLimpeza.click();
    });
    expect(mocks.apagar).toHaveBeenCalledTimes(1);

    // Enquanto a limpeza ainda não respondeu, a lixeira fica desabilitada e
    // tentar remover um item não abre o diálogo nem envia outro DELETE.
    const lixeira = hospedeiro.querySelector<HTMLButtonElement>(
      'button[title="Remover do Carrinho"]',
    );
    expect(lixeira?.disabled).toBe(true);
    await clicarLixeira();
    expect(document.body.textContent).not.toContain("Remover Item?");
    expect(mocks.apagar).toHaveBeenCalledTimes(1);

    await act(async () => {
      limpeza.resolver({ data: [{ id: "linha-1" }], error: null });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it("remocaoEmAndamentoRef permanece ativa até fetchUserData(true) resolver e libera após concluir", async () => {
    const exclusao = adiar();
    const releitura = adiar();
    mocks.apagar.mockReturnValue(exclusao.promessa);

    await abrirFicha();
    await abrirAbaCarrinho();
    expect(mocks.rpc).toHaveBeenCalledTimes(1);

    // Próxima chamada RPC (releitura silenciosa pós-delete) fica pendente.
    mocks.rpc.mockReturnValueOnce(releitura.promessa);

    await clicarLixeira();
    await act(async () => {
      botaoNoPortal("Remover Item").click();
    });
    expect(mocks.apagar).toHaveBeenCalledTimes(1);

    // DELETE resolve, disparando fetchUserData(true), que ainda fica em voo.
    await act(async () => {
      exclusao.resolver({ data: [{ id: "linha-1" }], error: null });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mocks.rpc).toHaveBeenCalledTimes(2);

    // Enquanto fetchUserData(true) não resolver:
    // 1) revalidação ao voltar NÃO pode disparar;
    vi.setSystemTime(Date.now() + 30_000);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mocks.rpc).toHaveBeenCalledTimes(2);

    // 2) diálogo segue aberto/travado e "Limpar Carrinho" segue bloqueado por cima da releitura em voo.
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    expect(botaoNoPortal("Removendo…").disabled).toBe(true);
    const botaoLimpar = [...hospedeiro.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Limpar Carrinho",
    ) as HTMLButtonElement;
    expect(botaoLimpar.disabled).toBe(true);
    await clicarBotaoLimparNaPagina();
    expect(mocks.apagar).toHaveBeenCalledTimes(1);

    // Releitura termina -> diálogo fecha e remocaoEmAndamentoRef solta.
    await act(async () => {
      releitura.resolver(criarFicha(CLIENTE_1));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(botaoLimpar.disabled).toBe(false);

    // Prova que a trava foi liberada após a releitura concluir: agora "Limpar Carrinho" prossegue.
    await clicarBotaoLimparNaPagina();
    await act(async () => {
      botaoNoPortal("Limpar Carrinho").click();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mocks.apagar).toHaveBeenCalledTimes(2);
  });
});
