// @vitest-environment jsdom
//
// "Quero desistir da compra": o que foi digitado e o protocolo vivem só no
// estado da folha, e uma atualização do app instalada ali recarregava a página
// e apagava os dois. Enquanto a folha estiver aberta com texto, envio em curso
// ou protocolo, a operação fica marcada como sensível e a atualização espera;
// ao esvaziar, fechar ou sair da tela, a marca sai.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { haOperacaoSensivel } from "@/lib/atualizacao/operacao-sensivel";

const { rpc, config } = vi.hoisted(() => ({
  rpc: vi.fn(),
  config: { storeSupportEmail: "", whatsappNumber: "" },
}));

vi.mock("@/lib/supabase", () => ({ supabase: { rpc } }));
vi.mock("@/contexts/StoreContext", () => ({ useStore: () => ({ config }) }));

import { DesistirDaCompraSheet } from "@/components/devolucao/DesistirDaCompraSheet";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const CONTATO = "WhatsApp ou e-mail usado na compra";

let hospedeiro: HTMLDivElement;
let raiz: Root;

beforeEach(() => {
  rpc.mockReset();
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(async () => {
  await act(async () => raiz.unmount());
  hospedeiro.remove();
  document.body.innerHTML = "";
});

async function renderizar(aberto: boolean) {
  await act(async () => {
    raiz.render(
      <DesistirDaCompraSheet
        aberto={aberto}
        onFechar={() => {}}
        voltarFoco={() => {}}
      />,
    );
  });
}

function campo(rotulo: string) {
  const label = Array.from(document.querySelectorAll("label")).find((l) =>
    l.textContent?.trim().startsWith(rotulo),
  );
  if (!label?.control) throw new Error(`Campo ausente: ${rotulo}`);
  return label.control as HTMLInputElement | HTMLTextAreaElement;
}

async function digitar(rotulo: string, valor: string) {
  const controle = campo(rotulo);
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(controle),
      "value",
    )?.set?.call(controle, valor);
    controle.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function clicar(texto: string) {
  const botao = Array.from(document.querySelectorAll("button")).find((b) =>
    b.textContent?.includes(texto),
  );
  if (!botao) throw new Error(`Botão ausente: ${texto}`);
  await act(async () => botao.click());
}

describe("DesistirDaCompraSheet segura a atualização", () => {
  it("marca enquanto há texto em qualquer um dos três campos e solta ao esvaziar", async () => {
    await renderizar(true);
    expect(haOperacaoSensivel()).toBe(false);

    for (const rotulo of ["Número do pedido", CONTATO, "Motivo"]) {
      await digitar(rotulo, "a");
      expect(haOperacaoSensivel(), rotulo).toBe(true);
      await digitar(rotulo, "");
      expect(haOperacaoSensivel(), rotulo).toBe(false);
    }
  });

  it("solta ao fechar a folha, mesmo guardando o rascunho, e ao sair da tela", async () => {
    await renderizar(true);
    await digitar(CONTATO, "visitante@example.com");
    expect(haOperacaoSensivel()).toBe(true);

    await renderizar(false);
    expect(haOperacaoSensivel()).toBe(false);

    await renderizar(true);
    expect(campo(CONTATO).value).toBe("visitante@example.com");
    expect(haOperacaoSensivel()).toBe(true);

    await act(async () => raiz.render(null));
    expect(haOperacaoSensivel()).toBe(false);
  });

  it("mantém a marca no envio em curso e com o protocolo na tela, mesmo com os campos apagados", async () => {
    let responder!: (valor: unknown) => void;
    rpc.mockReturnValue(
      new Promise((resolve) => {
        responder = resolve;
      }),
    );
    await renderizar(true);
    await digitar(CONTATO, "visitante@example.com");
    await clicar("Enviar pedido de desistência");
    await digitar(CONTATO, "");
    expect(haOperacaoSensivel()).toBe(true);

    await act(async () => {
      responder({
        data: {
          ok: true,
          protocolo: "DES-XYZ789",
          recebida_em: "2026-12-01T15:00:00Z",
        },
        error: null,
      });
    });
    expect(document.body.textContent).toContain("DES-XYZ789");
    expect(haOperacaoSensivel()).toBe(true);

    await clicar("Fechar");
    await renderizar(false);
    expect(haOperacaoSensivel()).toBe(false);
  });
});
