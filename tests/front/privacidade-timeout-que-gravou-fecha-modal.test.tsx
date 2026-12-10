// @vitest-environment jsdom
//
// Achado 5 — Pedido de privacidade / exclusão de conta em rede fraca:
// Quando o INSERT grava no servidor mas a resposta passa de 15 s, o hook
// dispara `recarregar()` em segundo plano e retorna `sem_rede`. Assim que
// `recarregar()` confirmar o pedido aberto (`situacao === "aberto"`), o modal
// precisa fechar automaticamente e limpar `falha`, mostrando direto o cartão
// verde do pedido enviado (em vez de ficar preso cobrindo a lista e induzir
// reenvio com erro 23505).
import { PrivacidadeEMeusDados } from "@/components/account/PrivacidadeEMeusDados";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { order, single } = vi.hoisted(() => ({
  order: vi.fn(),
  single: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => ({ eq: () => ({ order }) }),
      insert: () => ({ select: () => ({ single }) }),
    }),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);

const USER_ID = "cliente-privacidade-timeout";
const EMAIL_ATUAL = "antes@exemplo.invalid";

function botao(texto: string) {
  return [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
    b.textContent?.includes(texto),
  );
}

function dialogo() {
  return document.querySelector<HTMLElement>('[role="alertdialog"]');
}

function digitarEmail(valor: string) {
  const campo = document.getElementById(
    "privacidade-email-novo",
  ) as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!;
  act(() => {
    setter.call(campo, valor);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function pedido(
  tipo: "excluir_conta" | "corrigir_email",
  situacao: "aberto" | "recusado" = "aberto",
) {
  return {
    id: `ped-${tipo}-${situacao}`,
    user_id: USER_ID,
    tipo,
    email_novo: tipo === "corrigir_email" ? "novo@exemplo.invalid" : null,
    situacao,
    criado_em: "2026-11-08T12:00:00Z",
    atendido_em: situacao === "recusado" ? "2026-11-09T12:00:00Z" : null,
    observacao: null,
  };
}

describe("PrivacidadeEMeusDados — fechamento automático ao confirmar pedido pós-timeout", () => {
  let raiz: Root;
  let host: HTMLDivElement;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();
    order.mockResolvedValue({ data: [], error: null });
    single.mockReturnValue(new Promise(() => {}));
    host = document.createElement("div");
    document.body.appendChild(host);
    raiz = createRoot(host);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    host.remove();
    document.body.innerHTML = "";
    vi.useRealTimers();
  });

  async function montar() {
    await act(async () => {
      raiz.render(
        <PrivacidadeEMeusDados userId={USER_ID} emailAtual={EMAIL_ATUAL} />,
      );
    });
  }

  async function abrirEEnviar(tipo: "excluir_conta" | "corrigir_email") {
    await act(async () => {
      botao(
        tipo === "excluir_conta" ? "Pedir exclusão" : "Corrigir meu e-mail",
      )?.click();
    });
    if (tipo === "corrigir_email") {
      digitarEmail("novo@exemplo.invalid");
    }
    await act(async () => {
      botao(
        tipo === "excluir_conta" ? "Sim, pedir exclusão" : "Enviar pedido",
      )?.click();
    });
  }

  it.each(["excluir_conta", "corrigir_email"] as const)(
    "%s: após estouro de 15 s, assim que recarregar() confirmar o pedido aberto o modal fecha e limpa a falha",
    async (tipo) => {
      await montar();
      let resolverReleitura!: (valor: unknown) => void;
      order.mockReturnValueOnce(
        new Promise((resolve) => {
          resolverReleitura = resolve;
        }),
      );

      await abrirEEnviar(tipo);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_001);
      });

      // Enquanto a releitura ainda não respondeu, o aviso de incerteza aparece.
      expect(dialogo()).not.toBeNull();
      expect(dialogo()?.textContent).toContain("Sem conexão agora.");

      // A releitura chega confirmando o pedido gravado no servidor.
      await act(async () => {
        resolverReleitura({ data: [pedido(tipo, "aberto")], error: null });
      });

      expect(dialogo()).toBeNull();
      expect(host.querySelector('[role="alert"]')).toBeNull();
      expect(host.textContent).toContain("Pedido enviado em 08/11/2026");
      expect(
        botao(
          tipo === "excluir_conta" ? "Pedir exclusão" : "Corrigir meu e-mail",
        ),
      ).toBeUndefined();
    },
  );

  it.each(["excluir_conta", "corrigir_email"] as const)(
    "%s: quando recarregar() responde na hora após o timeout trazendo o pedido aberto, o modal fecha sem exigir clique",
    async (tipo) => {
      await montar();
      order.mockResolvedValueOnce({
        data: [pedido(tipo, "aberto")],
        error: null,
      });

      await abrirEEnviar(tipo);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_001);
      });

      expect(dialogo()).toBeNull();
      expect(host.querySelector('[role="alert"]')).toBeNull();
      expect(host.textContent).toContain("Pedido enviado em 08/11/2026");
    },
  );

  it("controle: se recarregar() pós-timeout confirmar que NÃO gravou (só pedido recusado anterior), o modal fica aberto para reenvio", async () => {
    const recusado = pedido("excluir_conta", "recusado");
    order.mockResolvedValue({ data: [recusado], error: null });
    await montar();

    await abrirEEnviar("excluir_conta");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_001);
    });

    expect(dialogo()).not.toBeNull();
    expect(dialogo()?.textContent).toContain("Sem conexão agora.");
    expect(botao("Sim, pedir exclusão")?.disabled).toBe(false);
  });

  it("controle: duplicado real (23505) continua fechando o modal e mostrando o aviso de pedido já existente", async () => {
    await montar();
    single.mockResolvedValueOnce({
      data: null,
      error: { code: "23505", message: "dup" },
    });
    order.mockResolvedValueOnce({
      data: [pedido("excluir_conta", "aberto")],
      error: null,
    });

    await abrirEEnviar("excluir_conta");

    expect(dialogo()).toBeNull();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "Você já tem um pedido igual esperando resposta",
    );
    expect(host.textContent).toContain("Pedido enviado em 08/11/2026");
  });
});
