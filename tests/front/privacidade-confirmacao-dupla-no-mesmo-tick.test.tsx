// @vitest-environment jsdom
//
// Blindagem da confirmação dupla no mesmo tick em PrivacidadeEMeusDados:
// sem trava síncrona `confirmandoRef`, dois cliques ou submits no mesmo tick
// (antes do re-render de `ocupada`) acionavam `pedir()` pela segunda vez; o
// hook `usePedidosDePrivacidade` devolvia `{ ok: false, falha: "ja_existe" }`,
// fazendo a tela fechar o diálogo enquanto o pedido real ainda estava em voo e
// deixar o aviso falso de pedido duplicado preso atrás da tela.
import { PrivacidadeEMeusDados } from "@/components/account/PrivacidadeEMeusDados";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { order, insert, single } = vi.hoisted(() => ({
  order: vi.fn(),
  insert: vi.fn(),
  single: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => ({ eq: () => ({ order }) }),
      insert: (...args: unknown[]) => {
        insert(...args);
        return { select: () => ({ single }) };
      },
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

const USER_ID = "conta-dupla-confirmacao";
const EMAIL_ATUAL = "antes@fixture.invalid";

function botao(texto: string, dentro: ParentNode = document.body) {
  return [...dentro.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
    (b.textContent ?? "").includes(texto),
  );
}

function dialogo() {
  return document.body.querySelector<HTMLElement>('[role="alertdialog"]');
}

function digitarEmail(valor: string) {
  const campo = document.getElementById(
    "privacidade-email-novo",
  ) as HTMLInputElement;
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(campo, valor);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function pedidoGravado(tipo: "excluir_conta" | "corrigir_email") {
  return {
    id: `ped-${tipo}`,
    user_id: USER_ID,
    tipo,
    email_novo: tipo === "corrigir_email" ? "novo@fixture.invalid" : null,
    situacao: "aberto",
    criado_em: "2026-12-03T12:00:00Z",
    atendido_em: null,
    observacao: null,
  };
}

describe("PrivacidadeEMeusDados — trava síncrona contra confirmação dupla no mesmo tick", () => {
  let raiz: Root;
  let host: HTMLDivElement;

  beforeEach(() => {
    vi.resetAllMocks();
    order.mockResolvedValue({ data: [], error: null });
    host = document.createElement("div");
    document.body.appendChild(host);
    raiz = createRoot(host);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    host.remove();
    document.body.innerHTML = "";
  });

  async function montar() {
    await act(async () => {
      raiz.render(
        <PrivacidadeEMeusDados userId={USER_ID} emailAtual={EMAIL_ATUAL} />,
      );
    });
  }

  it("exclusão: dois cliques no mesmo tick enviam um único insert, mantêm o diálogo aberto e fecham sem alerta falso", async () => {
    let resolver!: (valor: unknown) => void;
    single.mockReturnValue(
      new Promise((resolve) => {
        resolver = resolve;
      }),
    );

    await montar();
    act(() => botao("Pedir exclusão da minha conta")?.click());
    const confirmar = botao("Sim, pedir exclusão", dialogo()!);
    expect(confirmar).toBeDefined();

    await act(async () => {
      confirmar!.click();
      confirmar!.click();
    });

    expect(insert).toHaveBeenCalledTimes(1);
    expect(dialogo()).not.toBeNull();
    expect(document.body.textContent).not.toContain(
      "Você já tem um pedido igual esperando resposta",
    );

    await act(async () => {
      resolver({ data: pedidoGravado("excluir_conta"), error: null });
    });

    expect(dialogo()).toBeNull();
    expect(host.textContent).toContain("Pedido enviado em");
    expect(host.textContent).not.toContain(
      "Você já tem um pedido igual esperando resposta",
    );
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it("corrigir e-mail: dois submits no mesmo tick enviam um único insert, mantêm o diálogo aberto e fecham sem alerta falso", async () => {
    let resolver!: (valor: unknown) => void;
    single.mockReturnValue(
      new Promise((resolve) => {
        resolver = resolve;
      }),
    );

    await montar();
    act(() => botao("Corrigir meu e-mail")?.click());
    digitarEmail("novo@fixture.invalid");
    const form = document.getElementById(
      "form-email-da-conta",
    ) as HTMLFormElement;

    await act(async () => {
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
    });

    expect(insert).toHaveBeenCalledTimes(1);
    expect(dialogo()).not.toBeNull();
    expect(document.body.textContent).not.toContain(
      "Você já tem um pedido igual esperando resposta",
    );

    await act(async () => {
      resolver({ data: pedidoGravado("corrigir_email"), error: null });
    });

    expect(dialogo()).toBeNull();
    expect(host.textContent).toContain("Pedido enviado em");
    expect(host.textContent).toContain("novo@fixture.invalid");
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it("exclusão com duplo clique cujo envio real falha por rede mantém o diálogo aberto com erro de rede e solta a trava", async () => {
    let rejeitar!: (erro: unknown) => void;
    single.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejeitar = reject;
      }),
    );

    await montar();
    act(() => botao("Pedir exclusão da minha conta")?.click());
    const confirmar = botao("Sim, pedir exclusão", dialogo()!);

    await act(async () => {
      confirmar!.click();
      confirmar!.click();
    });

    expect(insert).toHaveBeenCalledTimes(1);
    expect(dialogo()).not.toBeNull();

    await act(async () => {
      rejeitar(new TypeError("Failed to fetch"));
    });

    expect(dialogo()).not.toBeNull();
    expect(dialogo()?.textContent).toContain("Sem conexão agora.");
    expect(document.body.textContent).not.toContain(
      "Você já tem um pedido igual esperando resposta",
    );

    // Após a falha, a trava foi solta no finally: nova tentativa funciona e limpa o alerta.
    single.mockResolvedValueOnce({
      data: pedidoGravado("excluir_conta"),
      error: null,
    });
    await act(async () => {
      botao("Sim, pedir exclusão", dialogo()!)?.click();
    });
    expect(insert).toHaveBeenCalledTimes(2);
    expect(dialogo()).toBeNull();
    expect(host.textContent).toContain("Pedido enviado em");
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it("e-mail inválido não prende a trava; corrigir o endereço e confirmar logo em seguida envia", async () => {
    single.mockResolvedValueOnce({
      data: pedidoGravado("corrigir_email"),
      error: null,
    });
    await montar();
    act(() => botao("Corrigir meu e-mail")?.click());
    digitarEmail("invalido");
    await act(async () => {
      botao("Enviar pedido", dialogo()!)?.click();
    });
    expect(insert).toHaveBeenCalledTimes(0);

    digitarEmail("novo@fixture.invalid");
    await act(async () => {
      botao("Enviar pedido", dialogo()!)?.click();
    });
    expect(insert).toHaveBeenCalledTimes(1);
    expect(dialogo()).toBeNull();
  });

  it("Voltar / Escape no mesmo tick do envio não fecha o diálogo enquanto o pedido está em voo", async () => {
    single.mockReturnValue(new Promise(() => {}));
    await montar();
    act(() => botao("Pedir exclusão da minha conta")?.click());
    const confirmar = botao("Sim, pedir exclusão", dialogo()!);
    const voltar = botao("Voltar", dialogo()!);

    await act(async () => {
      confirmar!.click();
      voltar!.click();
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });

    expect(insert).toHaveBeenCalledTimes(1);
    expect(dialogo()).not.toBeNull();
  });

  it("popstate (Voltar do celular) no mesmo tick do envio não fecha o diálogo enquanto o pedido está em voo", async () => {
    single.mockReturnValue(new Promise(() => {}));
    await montar();
    act(() => botao("Pedir exclusão da minha conta")?.click());
    const confirmar = botao("Sim, pedir exclusão", dialogo()!);

    await act(async () => {
      confirmar!.click();
      window.dispatchEvent(new PopStateEvent("popstate"));
    });

    expect(insert).toHaveBeenCalledTimes(1);
    expect(dialogo()).not.toBeNull();
  });

  it("controle: duplicado real do banco (23505) continua fechando o diálogo e exibindo o aviso", async () => {
    single.mockResolvedValueOnce({
      data: null,
      error: { code: "23505", message: "duplicate key" },
    });
    order
      .mockResolvedValueOnce({ data: [], error: null })
      .mockResolvedValueOnce({
        data: [pedidoGravado("excluir_conta")],
        error: null,
      });

    await montar();
    act(() => botao("Pedir exclusão da minha conta")?.click());
    await act(async () => {
      botao("Sim, pedir exclusão", dialogo()!)?.click();
    });

    expect(dialogo()).toBeNull();
    expect(host.textContent).toContain(
      "Você já tem um pedido igual esperando resposta",
    );
    expect(host.textContent).toContain("Pedido enviado em");
  });
});
