// @vitest-environment jsdom
//
// Frente B (28/09/2026): "Quem pode usar" no formulário de cupom do painel.
//   - exclusivo sem ninguém na lista não salva;
//   - exclusivo novo: cria o cupom e DEPOIS grava a lista (falha fechada:
//     se a lista falha, o cupom fica exclusivo de ninguém e a tela avisa);
//   - editar um cupom sem mexer no alcance não manda `alcance` (o painel
//     continua salvando com o banco de antes da migration);
//   - vitrine sem limite nem validade mostra o aviso;
//   - banco da loja SEM a coluna `alcance` (loja de teste: só recebe o site):
//     o bloco some e salvar cupom funciona como antes, sem lista nenhuma;
//   - administradora REBAIXADA (o banco recusa a lista com 42501): a tela diz
//     o motivo real, trava o salvar e não quebra.
// Molde: form-do-cupom-edita-pelo-id-da-rota.test.tsx.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AdminCouponFormView } from "@/views/admin/AdminCouponFormView";

const toastError = vi.fn();
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: (...args: unknown[]) => toastError(...args),
  }),
}));

vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => false,
}));
// O formulário lê as formas de pagamento da loja (aviso do cupom que cobre a
// compra inteira): sem provedor de loja nos testes, o dublê entra aqui.
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { formasPagamentoEntrega: ["pix", "card", "cash"] },
  }),
}));

const addCoupon = vi.fn();
const updateCoupon = vi.fn();
const listarClientesDoCupom = vi.fn();
const definirClientesDoCupom = vi.fn();
const buscarClientesParaCupom = vi.fn();
const onNavigate = vi.fn();

// O que a sonda do hook respondeu: o banco da loja já tem a coluna `alcance`?
let alcanceSuportado = true;
// A sonda já respondeu? Antes disso `alcanceSuportado=false` só quer dizer "ainda não sei".
let alcanceSondado = true;

let estadoCoupons: { coupons: Record<string, unknown>[]; loading: boolean } = {
  coupons: [],
  loading: false,
};

vi.mock("@/hooks/useCoupons", () => ({
  useCoupons: () => ({
    ...estadoCoupons,
    alcanceSuportado,
    alcanceSondado,
    addCoupon,
    updateCoupon,
    listarClientesDoCupom,
    definirClientesDoCupom,
    buscarClientesParaCupom,
  }),
}));

let container: HTMLElement | null = null;
let root: Root | null = null;

async function montar(couponId?: string) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(
      <AdminCouponFormView
        couponId={couponId}
        onNavigate={onNavigate}
        onSetDirty={() => {}}
      />,
    );
  });
  await act(async () => {});
}

function botao(texto: string): HTMLButtonElement {
  const achado = [...(container?.querySelectorAll("button") ?? [])].find(
    (b) =>
      b.textContent?.trim() === texto ||
      b.textContent?.trim().startsWith(texto) ||
      b.getAttribute("aria-label") === texto,
  );
  if (!achado) throw new Error(`botão "${texto}" não encontrado`);
  return achado as HTMLButtonElement;
}

async function digitar(seletor: string, valor: string, espera = 350) {
  const input = container?.querySelector(seletor);
  if (!input) throw new Error(`campo ${seletor} não encontrado`);
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  )?.set;
  act(() => {
    setter?.call(input, valor);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, espera));
  });
}

async function clicar(el: HTMLElement) {
  await act(async () => {
    el.click();
  });
  await act(async () => {});
}

beforeEach(() => {
  toastError.mockClear();
  addCoupon.mockReset();
  updateCoupon.mockReset();
  listarClientesDoCupom.mockReset();
  definirClientesDoCupom.mockReset();
  buscarClientesParaCupom.mockReset();
  onNavigate.mockClear();
  estadoCoupons = { coupons: [], loading: false };
  alcanceSuportado = true;
  alcanceSondado = true;
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
});

describe("formulário de cupom — Quem pode usar", () => {
  it("exclusivo sem nenhum cliente não salva", async () => {
    await montar();
    await digitar("#coupon-code", "VIPANA");
    await digitar("#coupon-value", "15");
    await clicar(botao("Clientes escolhidos"));
    await clicar(botao("Salvar Cupom"));
    expect(addCoupon).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith(
      "Escolha pelo menos um cliente para o cupom exclusivo.",
    );
  });

  it("exclusivo novo: cria o cupom e depois grava a lista escolhida", async () => {
    buscarClientesParaCupom.mockResolvedValue({
      clientes: [
        { id: "u-ana", full_name: "Ana Prova", email: "ana@prova.teste" },
      ],
      total: 1,
    });
    addCoupon.mockResolvedValue({ id: "cupom-novo" });
    definirClientesDoCupom.mockResolvedValue(undefined);

    await montar();
    await digitar("#coupon-code", "VIPANA");
    await digitar("#coupon-value", "15");
    await clicar(botao("Clientes escolhidos"));
    await digitar("#coupon-clientes-busca", "an", 400);
    expect(buscarClientesParaCupom).toHaveBeenCalledWith(
      "an",
      expect.any(AbortSignal),
    );
    await clicar(botao("Ana Prova"));
    expect(container?.textContent).toContain("Na lista (1)");

    await clicar(botao("Salvar Cupom"));
    expect(addCoupon).toHaveBeenCalledTimes(1);
    expect(addCoupon.mock.calls[0][0]).toMatchObject({
      code: "VIPANA",
      alcance: "exclusivo",
    });
    expect(definirClientesDoCupom).toHaveBeenCalledWith("cupom-novo", [
      "u-ana",
    ]);
    expect(onNavigate).toHaveBeenCalledWith("admin-coupons");
  });

  it("a lista falha depois de criar: a tela avisa que ninguém consegue usar", async () => {
    buscarClientesParaCupom.mockResolvedValue({
      clientes: [{ id: "u-ana", full_name: "Ana Prova", email: null }],
      total: 1,
    });
    addCoupon.mockResolvedValue({ id: "cupom-novo" });
    definirClientesDoCupom.mockRejectedValue(new Error("rede"));

    await montar();
    await digitar("#coupon-code", "VIPANA");
    await digitar("#coupon-value", "15");
    await clicar(botao("Clientes escolhidos"));
    await digitar("#coupon-clientes-busca", "an", 400);
    await clicar(botao("Ana Prova"));
    await clicar(botao("Salvar Cupom"));

    expect(toastError).toHaveBeenCalledWith(
      "O cupom foi salvo, mas a lista de clientes não.",
      expect.objectContaining({
        description: expect.stringContaining("Ninguém consegue usar"),
      }),
    );
  });

  it("editar sem mexer no alcance não manda a chave `alcance`", async () => {
    estadoCoupons = {
      coupons: [
        {
          id: "cupom-1",
          code: "NATAL",
          type: "percentage",
          value: 25,
          minPurchase: 0,
          usageLimit: 0,
          active: true,
          usageCount: 0,
          alcance: "codigo",
        },
      ],
      loading: false,
    };
    updateCoupon.mockResolvedValue(undefined);
    await montar("cupom-1");
    // Edição manda só o que mudou (lote 260): precisa haver outra mudança.
    await clicar(container?.querySelector("#coupon-active") as HTMLElement);
    await clicar(botao("Salvar Cupom"));
    expect(updateCoupon).toHaveBeenCalledTimes(1);
    expect("alcance" in updateCoupon.mock.calls[0][1]).toBe(false);
    expect(definirClientesDoCupom).not.toHaveBeenCalled();
  });

  it("editar um exclusivo carrega a lista do servidor", async () => {
    estadoCoupons = {
      coupons: [
        {
          id: "cupom-2",
          code: "VIPBIA",
          type: "fixed",
          value: 10,
          active: true,
          usageCount: 0,
          alcance: "exclusivo",
        },
      ],
      loading: false,
    };
    listarClientesDoCupom.mockResolvedValue([
      { id: "u-bia", nome: "Bia Prova", email: null },
    ]);
    await montar("cupom-2");
    expect(listarClientesDoCupom).toHaveBeenCalledWith("cupom-2");
    expect(container?.textContent).toContain("Na lista (1)");
    expect(container?.textContent).toContain("Bia Prova");
  });

  it("o fetch dos cupons chegando no meio da carga não perde a lista gravada", async () => {
    // Revisão, B2: um array novo de `coupons` cancelava a carga e a tela
    // ficava em "Carregando a lista…"; salvar trocava a lista real.
    const cupom = {
      id: "cupom-2",
      code: "VIPBIA",
      type: "fixed",
      value: 10,
      active: true,
      usageCount: 0,
      alcance: "exclusivo",
    };
    estadoCoupons = { coupons: [cupom], loading: false };
    let resolver: (v: unknown) => void = () => {};
    listarClientesDoCupom.mockReturnValue(
      new Promise((r) => {
        resolver = r;
      }),
    );
    buscarClientesParaCupom.mockResolvedValue({
      clientes: [{ id: "u-caio", full_name: "Caio Novo", email: null }],
      total: 1,
    });
    updateCoupon.mockResolvedValue(undefined);
    definirClientesDoCupom.mockResolvedValue(undefined);
    await montar("cupom-2");

    // Salvar enquanto a lista carrega é recusado.
    await clicar(botao("Salvar Cupom"));
    expect(updateCoupon).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith(
      "Aguarde: a lista de clientes deste cupom ainda está carregando.",
    );

    estadoCoupons = { coupons: [{ ...cupom }], loading: false };
    await act(async () => {
      root?.render(
        <AdminCouponFormView
          couponId="cupom-2"
          onNavigate={onNavigate}
          onSetDirty={() => {}}
        />,
      );
    });
    await act(async () => {
      resolver([
        { id: "u-bia", nome: "Bia Prova", email: null },
        { id: "u-duda", nome: "Duda", email: null },
      ]);
    });
    await act(async () => {});
    expect(container?.textContent).toContain("Na lista (2)");

    await digitar("#coupon-clientes-busca", "ca", 400);
    await clicar(botao("Caio Novo"));
    await clicar(botao("Salvar Cupom"));
    // A edição leva a lista junto: o hook só confirma depois das duas gravações.
    expect(updateCoupon).toHaveBeenCalledWith("cupom-2", expect.any(Object), [
      "u-bia",
      "u-caio",
      "u-duda",
    ]);
  });

  it("lista que não carregou trava a edição e o salvar, e oferece carregar de novo", async () => {
    estadoCoupons = {
      coupons: [
        {
          id: "cupom-3",
          code: "VIPX",
          type: "fixed",
          value: 10,
          active: true,
          usageCount: 0,
          alcance: "exclusivo",
        },
      ],
      loading: false,
    };
    listarClientesDoCupom.mockRejectedValueOnce(new Error("rede"));
    await montar("cupom-3");
    expect(container?.textContent).toContain("não carregou");
    const busca = container?.querySelector(
      "#coupon-clientes-busca",
    ) as HTMLInputElement;
    expect(busca.disabled).toBe(true);
    await clicar(botao("Salvar Cupom"));
    expect(updateCoupon).not.toHaveBeenCalled();
    expect(definirClientesDoCupom).not.toHaveBeenCalled();

    listarClientesDoCupom.mockResolvedValueOnce([
      { id: "u-x", nome: "Xis", email: null },
    ]);
    await clicar(botao("Carregar de novo"));
    await act(async () => {});
    expect(container?.textContent).toContain("Na lista (1)");
  });

  it("salvar que falha depois do otimista não deixa a lista travada", async () => {
    // Revisão, 2ª rodada (R2-b): o update otimista virava o alcance para
    // exclusivo, a falha revertia, e a tela ficava em "Carregando a lista…"
    // com o salvar recusado para sempre.
    const cupom = {
      id: "cupom-1",
      code: "NATAL",
      type: "percentage",
      value: 25,
      minPurchase: 0,
      usageLimit: 0,
      active: true,
      usageCount: 0,
      alcance: "codigo",
    };
    estadoCoupons = { coupons: [cupom], loading: false };
    listarClientesDoCupom.mockReturnValue(new Promise(() => {}));
    buscarClientesParaCupom.mockResolvedValue({
      clientes: [{ id: "u-ana", full_name: "Ana Prova", email: null }],
      total: 1,
    });
    const redesenhar = async () => {
      await act(async () => {
        root?.render(
          <AdminCouponFormView
            couponId="cupom-1"
            onNavigate={onNavigate}
            onSetDirty={() => {}}
          />,
        );
      });
    };
    updateCoupon.mockImplementation(
      async (_id: string, mudancas: Record<string, unknown>) => {
        // Como o useCoupons real: otimista antes do await, reverte na falha.
        estadoCoupons = {
          coupons: [{ ...cupom, ...mudancas }],
          loading: false,
        };
        await redesenhar();
        estadoCoupons = { coupons: [cupom], loading: false };
        await redesenhar();
        throw new Error("duplicate key");
      },
    );
    await montar("cupom-1");
    await clicar(botao("Clientes escolhidos"));
    await digitar("#coupon-clientes-busca", "an", 400);
    await clicar(botao("Ana Prova"));
    await clicar(botao("Salvar Cupom"));
    await act(async () => {});

    const busca = container?.querySelector(
      "#coupon-clientes-busca",
    ) as HTMLInputElement;
    expect(busca.disabled).toBe(false);
    expect(container?.textContent).not.toContain("Carregando a lista…");

    toastError.mockClear();
    updateCoupon.mockReset();
    updateCoupon.mockResolvedValue(undefined);
    definirClientesDoCupom.mockResolvedValue(undefined);
    await clicar(botao("Salvar Cupom"));
    expect(updateCoupon).toHaveBeenCalledTimes(1);
  });

  it("vitrine sem limite nem validade mostra o aviso", async () => {
    await montar();
    await clicar(botao("Todos os clientes"));
    expect(container?.textContent).toContain("sem limite de uso nem validade");
  });
  describe("banco da loja sem a coluna do alcance", () => {
    beforeEach(() => {
      alcanceSuportado = false;
    });

    it("enquanto a sonda não respondeu, o aviso 'Somente os campos básicos' não aparece", async () => {
      alcanceSondado = false;
      await montar();
      expect(container?.textContent).not.toContain("Somente os campos básicos");
      expect(container?.textContent).not.toContain("Quem pode usar");
    });

    it("o bloco 'Quem pode usar' não aparece", async () => {
      await montar();
      expect(container?.textContent).not.toContain("Quem pode usar");
      expect(container?.textContent).not.toContain("Clientes escolhidos");
      expect(container?.textContent).toContain("Somente os campos básicos");
    });

    it("criar cupom salva como sempre: sem alcance e sem lista", async () => {
      addCoupon.mockResolvedValue({ id: "cupom-novo" });
      await montar();
      await digitar("#coupon-code", "NATAL");
      await digitar("#coupon-value", "15");
      await clicar(botao("Salvar Cupom"));
      expect(addCoupon).toHaveBeenCalledTimes(1);
      expect("alcance" in addCoupon.mock.calls[0][0]).toBe(false);
      expect(definirClientesDoCupom).not.toHaveBeenCalled();
      expect(onNavigate).toHaveBeenCalledWith("admin-coupons");
    });

    it("cupom que veio marcado exclusivo (sonda inconclusiva): não pergunta a lista, não trava e não manda alcance", async () => {
      estadoCoupons = {
        coupons: [
          {
            id: "cupom-2",
            code: "VIPBIA",
            type: "fixed",
            value: 10,
            active: true,
            usageCount: 0,
            alcance: "exclusivo",
          },
        ],
        loading: false,
      };
      updateCoupon.mockResolvedValue(undefined);
      await montar("cupom-2");
      expect(listarClientesDoCupom).not.toHaveBeenCalled();
      // Edição manda só o que mudou (lote 260): precisa haver outra mudança.
      await clicar(container?.querySelector("#coupon-active") as HTMLElement);
      await clicar(botao("Salvar Cupom"));
      expect(toastError).not.toHaveBeenCalled();
      expect(updateCoupon).toHaveBeenCalledTimes(1);
      expect("alcance" in updateCoupon.mock.calls[0][1]).toBe(false);
      expect(definirClientesDoCupom).not.toHaveBeenCalled();
    });
  });

  describe("administradora rebaixada (o banco recusa com 42501)", () => {
    const exclusivo = {
      id: "cupom-4",
      code: "VIPDEDA",
      type: "fixed",
      value: 10,
      active: true,
      usageCount: 0,
      alcance: "exclusivo",
    };

    it("a lista não carrega: a tela diz que falta permissão (não 'tente de novo'), trava o salvar e não quebra", async () => {
      estadoCoupons = { coupons: [exclusivo], loading: false };
      listarClientesDoCupom.mockRejectedValue({
        code: "42501",
        message: "permission denied",
      });
      await montar("cupom-4");
      expect(toastError).toHaveBeenCalledWith(
        "Sua conta não tem mais permissão de administrador para ver os clientes deste cupom.",
      );
      expect(container?.textContent).toContain("não carregou");
      await clicar(botao("Salvar Cupom"));
      expect(updateCoupon).not.toHaveBeenCalled();
      expect(definirClientesDoCupom).not.toHaveBeenCalled();
    });

    it("a lista não grava: o aviso não manda 'salvar de novo', que não adiantaria", async () => {
      buscarClientesParaCupom.mockResolvedValue({
        clientes: [{ id: "u-ana", full_name: "Ana Prova", email: null }],
        total: 1,
      });
      addCoupon.mockResolvedValue({ id: "cupom-novo" });
      definirClientesDoCupom.mockRejectedValue({
        code: "42501",
        message: "permission denied",
      });
      await montar();
      await digitar("#coupon-code", "VIPANA");
      await digitar("#coupon-value", "15");
      await clicar(botao("Clientes escolhidos"));
      await digitar("#coupon-clientes-busca", "an", 400);
      await clicar(botao("Ana Prova"));
      await clicar(botao("Salvar Cupom"));
      expect(toastError).toHaveBeenCalledWith(
        "O cupom foi salvo, mas a lista de clientes não.",
        expect.objectContaining({
          description: expect.stringContaining("não tem mais permissão"),
        }),
      );
    });

    it("outro erro ao carregar continua com a frase de sempre", async () => {
      estadoCoupons = { coupons: [exclusivo], loading: false };
      listarClientesDoCupom.mockRejectedValue(new Error("rede"));
      await montar("cupom-4");
      expect(toastError).toHaveBeenCalledWith(
        "Não foi possível carregar os clientes deste cupom.",
      );
    });
  });

  describe("sessão vencida ao gravar a lista do cupom exclusivo", () => {
    it.each([
      { status: 401, message: "Unauthorized" },
      { code: "PGRST301", message: "JWT expired" },
      { code: "PGRST303", message: "JWT expired" },
      { message: "JWT expired" },
    ])(
      "orienta entrar de novo e salvar a lista sem mudar o fluxo (%j)",
      async (erroDeSessao) => {
        buscarClientesParaCupom.mockResolvedValue({
          clientes: [{ id: "u-ana", full_name: "Ana Prova", email: null }],
          total: 1,
        });
        addCoupon.mockResolvedValue({ id: "cupom-novo" });
        definirClientesDoCupom.mockRejectedValue(erroDeSessao);

        await montar();
        await digitar("#coupon-code", "VIPANA");
        await digitar("#coupon-value", "15");
        await clicar(botao("Clientes escolhidos"));
        await digitar("#coupon-clientes-busca", "an", 400);
        await clicar(botao("Ana Prova"));
        await clicar(botao("Salvar Cupom"));

        expect(toastError).toHaveBeenCalledWith(
          "O cupom foi salvo, mas a lista de clientes não.",
          expect.objectContaining({
            description: expect.stringContaining(
              "Entre de novo e salve a lista de clientes do cupom",
            ),
          }),
        );
        const descricao = String(
          (toastError.mock.calls[0]?.[1] as { description?: string })
            ?.description ?? "",
        );
        expect(descricao).toContain("Ninguém consegue usar");
        expect(descricao).not.toContain("não tem mais permissão");
        expect(descricao).not.toContain("Abra o cupom e salve de novo");
        expect(onNavigate).toHaveBeenCalledWith("admin-coupons");
      },
    );
  });
});
