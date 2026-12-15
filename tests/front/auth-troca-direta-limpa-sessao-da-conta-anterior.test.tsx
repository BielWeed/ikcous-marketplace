// @vitest-environment jsdom
//
// Privacidade na troca direta de conta (A -> B sem SIGNED_OUT):
// `limparDadosDaContaAnterior` não apagava retrato do pedido consultado por
// código, rascunhos de checkout e devolução, recibo, pedido pendente, pedido
// sem resposta nem cadastro pendente (CPF) — a conta B podia ver dados de A.
// Agora apaga tudo da conta anterior sem apagar dados que já pertençam à
// conta B que está entrando (nem o carrinho de visitante no login visitante -> B).
import { lerPendente, salvarPendente } from "@/lib/cpf-pendente-do-cadastro";
import { PREFIXO_DO_RASCUNHO_DA_DEVOLUCAO } from "@/lib/limpar-rascunhos-da-devolucao";
import {
  guardarPedidoPendenteDoCheckout,
  lerPedidoPendenteDoCheckout,
} from "@/lib/pedido-pendente-do-checkout";
import {
  guardarPedidoSemResposta,
  lerPedidoSemResposta,
} from "@/lib/pedido-sem-resposta";
import {
  lerRascunhoDoCheckout,
  rascunhoVazio,
  salvarRascunhoDoCheckout,
} from "@/lib/rascunho-do-checkout";
import {
  guardarReciboDoCheckout,
  lerReciboDoCheckout,
} from "@/lib/recibo-do-checkout";
import {
  lerRetiradaEscolhida,
  salvarRetiradaEscolhida,
} from "@/lib/retirada-escolhida";
import { supabase } from "@/lib/supabase";
import type { Order } from "@/types";
import { act, useContext, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: vi.fn(),
      getUser: vi.fn(),
      onAuthStateChange: vi.fn(),
      signOut: vi.fn().mockResolvedValue({ error: null }),
    },
    rpc: vi.fn(),
    from: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function criarStorageFake() {
  const armazem = new Map<string, string>();
  return {
    getItem: (chave: string) => armazem.get(chave) ?? null,
    setItem: (chave: string, valor: string) => {
      armazem.set(chave, valor);
    },
    removeItem: (chave: string) => {
      armazem.delete(chave);
    },
    clear: () => {
      armazem.clear();
    },
    key: (index: number) => Array.from(armazem.keys()).at(index) ?? null,
    get length() {
      return armazem.size;
    },
  };
}

// A marca "escolhi retirar na loja" (sessionStorage) para o mesmo CEP/carrinho.
function marcarRetirada(conta: string | null) {
  salvarRetiradaEscolhida(sessionStorage, {
    opcaoId: "store-pickup",
    cep: "38500000",
    assinatura: "prod-1:1",
    conta,
  });
}
function retiradaGuardadaPara(conta: string | null) {
  return lerRetiradaEscolhida(sessionStorage, {
    cep: "38500000",
    assinatura: "prod-1:1",
    conta,
  });
}

const PEDIDO_ID_A = "11111111-1111-4111-8111-111111111111";
const PEDIDO_ID_B = "22222222-2222-4222-8222-222222222222";

const PEDIDO_CONSULTADO: Order = {
  id: PEDIDO_ID_A,
  customer: { name: "Ana", whatsapp: "34999990001" },
  items: [],
  subtotal: 50,
  shipping: 0,
  discount: 0,
  total: 50,
  paymentMethod: "pix",
  status: "processing",
  cancelledAfterShipping: false,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

describe("AuthContext — troca direta A -> B limpa sessão da conta anterior sem apagar dados da conta B", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let callbacksAuth: Array<(event: string, session: unknown) => unknown>;
  let usuarioAtualId: string | null;
  let gravarRetrato: (pedidos: Order[]) => void;
  let lerRetrato: () => { pedidos: Order[] } | null;

  function Sonda({
    authContext,
  }: {
    readonly authContext: React.Context<{ user: { id: string } | null }>;
  }) {
    const ctx = useContext(authContext);
    useEffect(() => {
      usuarioAtualId = ctx.user?.id ?? null;
    });
    return null;
  }

  beforeEach(() => {
    vi.stubGlobal("localStorage", criarStorageFake());
    vi.stubGlobal("sessionStorage", criarStorageFake());
    callbacksAuth = [];
    usuarioAtualId = null;
    (supabase.auth.getSession as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { session: null },
    });
    (
      supabase.auth.onAuthStateChange as ReturnType<typeof vi.fn>
    ).mockImplementation(
      (callback: (event: string, session: unknown) => unknown) => {
        callbacksAuth.push(callback);
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      },
    );
    (supabase.rpc as ReturnType<typeof vi.fn>).mockImplementation(
      (nome: string) =>
        nome === "get_my_complete_profile"
          ? Promise.resolve({ data: [{ full_name: "Conta" }], error: null })
          : Promise.resolve({ data: false, error: null }),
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
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montar() {
    vi.resetModules();
    const { AuthContext, AuthProvider } = await import(
      "@/contexts/AuthContext"
    );
    const retratoMod = await import("@/lib/retrato-do-convidado");
    gravarRetrato = retratoMod.gravarRetratoDoConvidado;
    lerRetrato = retratoMod.lerRetratoDoConvidado;
    await act(async () => {
      raiz.render(
        <AuthProvider>
          <Sonda
            authContext={
              AuthContext as unknown as React.Context<{
                user: { id: string } | null;
              }>
            }
          />
        </AuthProvider>,
      );
    });
  }

  async function emitir(evento: string, id: string) {
    const sessaoFake = {
      access_token: `sessao-teste-${id}`,
      user: { id, email: `${id.toLowerCase()}@exemplo.com` },
    };
    await act(async () => {
      for (const callback of callbacksAuth) void callback(evento, sessaoFake);
      await new Promise((r) => setTimeout(r, 30));
    });
  }

  function semearDadosDaContaA() {
    gravarRetrato([PEDIDO_CONSULTADO]);
    salvarRascunhoDoCheckout(sessionStorage, {
      ...rascunhoVazio(),
      nome: "Ana da Conta A",
      whatsapp: "34999990001",
      contaDosDados: "A",
      cupom: "EXCLUSIVO-A",
      contaDoCupom: "A",
    });
    sessionStorage.setItem(
      `${PREFIXO_DO_RASCUNHO_DA_DEVOLUCAO}A:${PEDIDO_ID_A}`,
      JSON.stringify({ motivo: "Texto privado da A" }),
    );
    guardarReciboDoCheckout("A", PEDIDO_ID_A);
    guardarPedidoPendenteDoCheckout("A", PEDIDO_ID_A);
    marcarRetirada("A");
    guardarPedidoSemResposta({
      orderData: { idempotencyKey: "chave-sem-resposta", items: [] },
      ehOnline: false,
      metodoOnline: "pix",
      itens: [],
      valor: 50,
      cpfParaRpc: undefined,
      contaEsperada: null,
      semConta: true,
    });
    salvarPendente({
      userId: "A",
      email: "a@exemplo.com",
      cpf: "52998224725",
    });
  }

  it.each(["SIGNED_IN", "USER_UPDATED"])(
    "troca direta A -> B via %s apaga retrato do pedido, rascunhos, recibo, pedido pendente e cadastro pendente da conta A",
    async (evento) => {
      await montar();
      await emitir("SIGNED_IN", "A");
      semearDadosDaContaA();

      expect(lerRetrato()?.pedidos[0]?.id).toBe(PEDIDO_ID_A);
      expect(lerRascunhoDoCheckout(sessionStorage)?.nome).toBe(
        "Ana da Conta A",
      );
      expect(
        sessionStorage.getItem(
          `${PREFIXO_DO_RASCUNHO_DA_DEVOLUCAO}A:${PEDIDO_ID_A}`,
        ),
      ).not.toBeNull();
      expect(lerReciboDoCheckout("A")).toBe(PEDIDO_ID_A);
      expect(lerPedidoPendenteDoCheckout("A")).toBe(PEDIDO_ID_A);
      expect(lerPedidoSemResposta(null)).not.toBeNull();
      expect(lerPendente()?.userId).toBe("A");
      expect(retiradaGuardadaPara("A")).toBe("store-pickup");

      await emitir(evento, "B");

      expect(usuarioAtualId).toBe("B");
      expect(lerRetrato()).toBeNull();
      expect(lerRascunhoDoCheckout(sessionStorage)).toBeNull();
      expect(
        sessionStorage.getItem(
          `${PREFIXO_DO_RASCUNHO_DA_DEVOLUCAO}A:${PEDIDO_ID_A}`,
        ),
      ).toBeNull();
      expect(lerReciboDoCheckout("A")).toBeNull();
      expect(lerPedidoPendenteDoCheckout("A")).toBeNull();
      expect(lerPedidoSemResposta(null)).toBeNull();
      expect(lerPendente()).toBeNull();
      // A escolha de retirar da conta A não passa para a B (nem para convidado).
      expect(retiradaGuardadaPara("B")).toBeNull();
      expect(retiradaGuardadaPara("A")).toBeNull();
      expect(sessionStorage.getItem("ikcous-retirada-escolhida-v1")).toBeNull();
    },
  );

  it("na troca direta A -> B, preserva dados que já pertencem à conta B que está entrando", async () => {
    await montar();
    await emitir("SIGNED_IN", "A");

    // Dados da conta A que precisam sumir.
    guardarPedidoPendenteDoCheckout("A", PEDIDO_ID_A);
    sessionStorage.setItem(
      `${PREFIXO_DO_RASCUNHO_DA_DEVOLUCAO}A:${PEDIDO_ID_A}`,
      JSON.stringify({ motivo: "Motivo da A" }),
    );
    gravarRetrato([PEDIDO_CONSULTADO]);

    // Dados que pertencem à conta B que está entrando.
    salvarPendente({
      userId: "B",
      email: "b@exemplo.com",
      cpf: "52998224725",
    });
    guardarPedidoPendenteDoCheckout("B", PEDIDO_ID_B);
    guardarReciboDoCheckout("B", PEDIDO_ID_B);
    salvarRascunhoDoCheckout(sessionStorage, {
      ...rascunhoVazio(),
      nome: "Bia da Conta B",
      contaDosDados: "B",
      cupom: null,
      contaDoCupom: null,
    });
    sessionStorage.setItem(
      `${PREFIXO_DO_RASCUNHO_DA_DEVOLUCAO}B:${PEDIDO_ID_B}`,
      JSON.stringify({ motivo: "Motivo da B" }),
    );

    // USER_UPDATED troca a conta sem disparar a retomada automática de CPF,
    // permitindo provar que `limparDadosDaContaAnterior` não apagou o de B.
    await emitir("USER_UPDATED", "B");

    expect(usuarioAtualId).toBe("B");
    expect(lerRetrato()).toBeNull();
    expect(lerPedidoPendenteDoCheckout("A")).toBeNull();
    expect(
      sessionStorage.getItem(
        `${PREFIXO_DO_RASCUNHO_DA_DEVOLUCAO}A:${PEDIDO_ID_A}`,
      ),
    ).toBeNull();

    expect(lerPendente()?.userId).toBe("B");
    expect(lerPedidoPendenteDoCheckout("B")).toBe(PEDIDO_ID_B);
    expect(lerReciboDoCheckout("B")).toBe(PEDIDO_ID_B);
    expect(lerRascunhoDoCheckout(sessionStorage)?.nome).toBe("Bia da Conta B");
    expect(
      sessionStorage.getItem(
        `${PREFIXO_DO_RASCUNHO_DA_DEVOLUCAO}B:${PEDIDO_ID_B}`,
      ),
    ).not.toBeNull();
  });

  it("a escolha de retirar do VISITANTE vale para quem entrou na conta no meio da compra", async () => {
    await montar();
    await emitir("SIGNED_IN", "A");
    marcarRetirada(null);

    await emitir("USER_UPDATED", "B");

    expect(usuarioAtualId).toBe("B");
    expect(retiradaGuardadaPara("B")).toBe("store-pickup");
  });

  it("visitante -> conta B não apaga o carrinho do visitante", async () => {
    await montar();
    localStorage.setItem(
      "marketplace_cart_v1",
      JSON.stringify([{ product: { id: "prod-1" }, quantity: 1 }]),
    );

    await emitir("SIGNED_IN", "B");

    expect(usuarioAtualId).toBe("B");
    expect(localStorage.getItem("marketplace_cart_v1")).toContain("prod-1");
  });
});
