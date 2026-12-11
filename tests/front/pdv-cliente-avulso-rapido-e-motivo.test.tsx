// @vitest-environment jsdom
//
// Achado 5: no Cliente avulso:
// 1. O rótulo indica que Nome é obrigatório e o botão desabilitado explica por
//    quê (via `aria-describedby`, sem interferir na região `[role="status"]`
//    do aviso de WhatsApp).
// 2. Digitar o Nome habilita "Confirmar cliente avulso" imediatamente (0 ms),
//    sem perder o primeiro toque na janela de 200 ms.
// 3. Digitar o WhatsApp e confirmar em < 200 ms sem `blur` (cenário do iPhone)
//    salva o WhatsApp junto com o Nome, sem perdê-lo no unmount.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

import {
  ClienteDaVenda,
  type PaginaDeClientesEncontrados,
} from "@/components/admin/pdv/ClienteDaVenda";
import type {
  AcaoDaVenda,
  ClienteDaVenda as ClienteDaVendaEstado,
} from "@/hooks/useVendaPresencial";

const ID_NOME = "nome-do-cliente-avulso";
const ID_FONE = "whatsapp-do-cliente-avulso";

function digitarInput(id: string, valor: string): void {
  const el = document.getElementById(id) as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(
    globalThis.HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(el, valor);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function botao(
  raizDom: ParentNode,
  texto: string,
): HTMLButtonElement | undefined {
  return [...raizDom.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

describe("ClienteDaVenda — cliente avulso explica obrigatoriedade e não perde toque rápido", () => {
  let raiz: Root | null;
  let hospedeiro: HTMLDivElement;
  const despachar = vi.fn((_acao: AcaoDaVenda) => {});
  const buscar = vi.fn(
    async (_termo: string): Promise<PaginaDeClientesEncontrados> => ({
      clientes: [],
      total: 0,
    }),
  );

  beforeEach(() => {
    vi.useFakeTimers();
    despachar.mockClear();
    buscar.mockClear();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    if (raiz) {
      const alvo = raiz;
      raiz = null;
      act(() => {
        alvo.unmount();
      });
    }
    hospedeiro.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function montar(
    cliente: ClienteDaVendaEstado = { tipo: "sem_cliente" },
  ): Promise<void> {
    await act(async () => {
      raiz!.render(
        <ClienteDaVenda
          cliente={cliente}
          despachar={despachar}
          buscarClientes={buscar}
        />,
      );
      await vi.advanceTimersByTimeAsync(0);
    });
  }

  it("indica 'Nome (obrigatório)' e explica por que 'Confirmar cliente avulso' está desligado", async () => {
    await montar();
    await act(async () => {
      botao(hospedeiro, "Cliente avulso")!.click();
    });

    const rotuloNome = hospedeiro.querySelector(`label[for="${ID_NOME}"]`);
    expect(rotuloNome?.textContent).toContain("Nome (obrigatório)");

    const confirmar = botao(hospedeiro, "Confirmar cliente avulso")!;
    expect(confirmar.disabled).toBe(true);
    const idAjuda = confirmar.getAttribute("aria-describedby");
    expect(idAjuda).toBeTruthy();
    const ajuda = document.getElementById(idAjuda!);
    expect(ajuda?.textContent).toContain("Informe o nome");

    // Não cria outro [role="status"] antes de `#aviso-whatsapp-avulso`.
    const regiaoStatus = hospedeiro.querySelector('[role="status"]');
    expect(regiaoStatus?.id).toBe("aviso-whatsapp-avulso");
    expect(regiaoStatus?.textContent).toBe("");
  });

  it("digitar o Nome e tocar em 'Confirmar cliente avulso' antes de 200 ms funciona no primeiro toque", async () => {
    await montar();
    await act(async () => {
      botao(hospedeiro, "Cliente avulso")!.click();
    });

    await act(async () => {
      digitarInput(ID_NOME, "  Beto Rápido  ");
    });

    // Antes de qualquer avanço de relógio (< 200 ms): já está habilitado.
    const confirmar = botao(hospedeiro, "Confirmar cliente avulso")!;
    expect(confirmar.disabled).toBe(false);
    expect(confirmar.hasAttribute("aria-describedby")).toBe(false);

    await act(async () => {
      confirmar.click();
    });

    expect(despachar.mock.calls).toEqual([
      [
        {
          tipo: "cliente_definido",
          cliente: { tipo: "avulso", nome: "Beto Rápido", whatsapp: "" },
        },
      ],
      [{ tipo: "etapa_pedida", etapa: "cupom" }],
    ]);
  });

  it("cenário do iPhone (sem blur e < 200 ms): WhatsApp recém-digitado não se perde ao confirmar rápido", async () => {
    await montar({ tipo: "avulso", nome: "Beto", whatsapp: "" });

    await act(async () => {
      digitarInput(ID_FONE, "11999998888");
    });

    // Toca imediatamente (< 200 ms, sem blur) e desmonta o componente como ao
    // voltar para o cupom — o timer de 200 ms nunca chega a disparar.
    await act(async () => {
      botao(hospedeiro, "Confirmar cliente avulso")!.click();
    });
    const alvo = raiz;
    raiz = null;
    act(() => {
      alvo?.unmount();
    });

    expect(despachar.mock.calls).toEqual([
      [
        {
          tipo: "cliente_definido",
          cliente: {
            tipo: "avulso",
            nome: "Beto",
            whatsapp: "11999998888",
          },
        },
      ],
      [{ tipo: "etapa_pedida", etapa: "cupom" }],
    ]);
  });

  it("colar WhatsApp com +55 e confirmar em 0 ms sem blur envia os dígitos nacionais normalizados", async () => {
    await montar();
    await act(async () => {
      botao(hospedeiro, "Cliente avulso")!.click();
    });
    await act(async () => {
      digitarInput(ID_NOME, "Maria");
      digitarInput(ID_FONE, "+55 34 99876-5432");
    });
    await act(async () => {
      botao(hospedeiro, "Confirmar cliente avulso")!.click();
    });

    expect(despachar.mock.calls).toEqual([
      [
        {
          tipo: "cliente_definido",
          cliente: {
            tipo: "avulso",
            nome: "Maria",
            whatsapp: "34998765432",
          },
        },
      ],
      [{ tipo: "etapa_pedida", etapa: "cupom" }],
    ]);
  });
});
