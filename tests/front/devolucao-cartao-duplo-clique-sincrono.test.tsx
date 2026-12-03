// @vitest-environment jsdom
//
// Cartão de devolução no pedido: trava síncrona contra duplo clique no mesmo
// tick (antes de o React re-renderizar o `disabled`) em cancelar devolução,
// "Já postei o pacote" e envio de código de rastreio.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Desfecho } from "@/hooks/useDevolucaoCliente";
import type { DevolucaoDetalhe } from "@/types/devolucao";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  }),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: () => Promise.resolve({ data: null, error: null }),
        }),
      }),
    }),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function criarDevolucao(
  sobrescreve: Partial<DevolucaoDetalhe> = {},
): DevolucaoDetalhe {
  return {
    id: "d-1",
    protocolo: "DV1",
    order_id: "o-1",
    tipo: "arrependimento",
    motivo: "desisti",
    detalhe: null,
    resolucao_desejada: "reembolso",
    resolucao_final: null,
    modalidade: "nacional",
    metodo_retorno: "envio_proprio",
    status: "aprovada",
    valor_itens: 100,
    valor_frete_ida: 0,
    valor_reembolso: null,
    refund_id: null,
    reembolso_manual: false,
    fotos: [],
    codigo_rastreio: null,
    codigo_postagem: null,
    me_reverse_id: null,
    etiqueta_url: null,
    coleta_em: null,
    mensagem_loja: null,
    observacao_inspecao: null,
    entregue_em: null,
    prazo_ate: "2026-10-30",
    politica: null,
    created_at: "2026-10-20T12:00:00Z",
    aprovada_em: "2026-10-21T12:00:00Z",
    postada_em: null,
    recebida_em: null,
    concluida_em: null,
    encerrada_em: null,
    itens: [
      { id: "i-1", quantidade: 1, valor_unitario: 100, product_name: "Tênis" },
    ],
    eventos: [],
    pedido: null,
    ...sobrescreve,
  } as unknown as DevolucaoDetalhe;
}

function pendurada<T>() {
  let resolver!: (v: T) => void;
  let rejeitar!: (e: unknown) => void;
  const promessa = new Promise<T>((resolve, reject) => {
    resolver = resolve;
    rejeitar = reject;
  });
  return { promessa, resolver, rejeitar };
}

let raiz: Root;
let hospedeiro: HTMLDivElement;

beforeEach(() => {
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
  document.body.innerHTML = "";
});

function botao(texto: string): HTMLButtonElement | undefined {
  return Array.from(document.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === texto,
  );
}

async function digitarRastreio(texto: string) {
  const campo = document.querySelector<HTMLInputElement>(
    "#rastreio-devolucao-d-1",
  ) as HTMLInputElement;
  expect(campo).toBeTruthy();
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set?.call(campo, texto);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return campo;
}

describe("DevolucaoDoPedidoCard — trava síncrona contra duplo clique", () => {
  it("duplo clique síncrono em 'Sim, cancelar' no mesmo act chama onCancelar 1x só", async () => {
    const { DevolucaoDoPedidoCard } = await import(
      "@/components/devolucao/DevolucaoDoPedidoCard"
    );
    const p = pendurada<Desfecho>();
    const onCancelar = vi.fn(() => p.promessa);
    await act(async () => {
      raiz.render(
        <DevolucaoDoPedidoCard
          atual={criarDevolucao({ status: "solicitada" })}
          anteriores={[]}
          enderecoDaLoja={null}
          horarioDaLoja={null}
          onCancelar={onCancelar}
          onInformarEnvio={vi.fn()}
        />,
      );
    });

    await act(async () => {
      botao("Cancelar devolução")?.click();
    });
    const confirmar = botao("Sim, cancelar");
    expect(confirmar).toBeDefined();

    await act(async () => {
      confirmar?.click();
      confirmar?.click();
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });

    expect(onCancelar).toHaveBeenCalledTimes(1);

    await act(async () => {
      p.resolver({ ok: false, erro: "Falhou" });
    });
  });

  it("duplo clique síncrono em 'Já postei o pacote' no mesmo act chama onInformarEnvio 1x só", async () => {
    const { DevolucaoDoPedidoCard } = await import(
      "@/components/devolucao/DevolucaoDoPedidoCard"
    );
    const p = pendurada<Desfecho>();
    const onInformarEnvio = vi.fn(() => p.promessa);
    await act(async () => {
      raiz.render(
        <DevolucaoDoPedidoCard
          atual={criarDevolucao({
            status: "aprovada",
            metodo_retorno: "etiqueta_reversa",
            codigo_postagem: "POST12345",
          })}
          anteriores={[]}
          enderecoDaLoja={null}
          horarioDaLoja={null}
          onCancelar={vi.fn()}
          onInformarEnvio={onInformarEnvio}
        />,
      );
    });

    const jaPostei = botao("Já postei o pacote");
    expect(jaPostei).toBeDefined();

    await act(async () => {
      jaPostei?.click();
      jaPostei?.click();
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });

    expect(onInformarEnvio).toHaveBeenCalledTimes(1);
    expect(onInformarEnvio).toHaveBeenCalledWith("d-1", "POST12345");

    await act(async () => {
      p.resolver({ ok: true, valor: undefined });
    });
  });

  it("duplo submit síncrono no envio de rastreio no mesmo act chama onInformarEnvio 1x só", async () => {
    const { DevolucaoDoPedidoCard } = await import(
      "@/components/devolucao/DevolucaoDoPedidoCard"
    );
    const p = pendurada<Desfecho>();
    const onInformarEnvio = vi.fn(() => p.promessa);
    await act(async () => {
      raiz.render(
        <DevolucaoDoPedidoCard
          atual={criarDevolucao({
            status: "aprovada",
            metodo_retorno: "envio_proprio",
          })}
          anteriores={[]}
          enderecoDaLoja={null}
          horarioDaLoja={null}
          onCancelar={vi.fn()}
          onInformarEnvio={onInformarEnvio}
        />,
      );
    });

    const campo = await digitarRastreio("AB123456789BR");
    const form = campo.closest("form")!;

    await act(async () => {
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });

    expect(onInformarEnvio).toHaveBeenCalledTimes(1);

    await act(async () => {
      p.resolver({ ok: true, valor: undefined });
    });
  });

  it("CONTROLE: rastreio curto (< 5 chars) mostra erro sem travar a ref — envio seguinte com >= 5 funciona", async () => {
    const { DevolucaoDoPedidoCard } = await import(
      "@/components/devolucao/DevolucaoDoPedidoCard"
    );
    const onInformarEnvio = vi.fn().mockResolvedValue({ ok: true });
    await act(async () => {
      raiz.render(
        <DevolucaoDoPedidoCard
          atual={criarDevolucao({
            status: "aprovada",
            metodo_retorno: "envio_proprio",
          })}
          anteriores={[]}
          enderecoDaLoja={null}
          horarioDaLoja={null}
          onCancelar={vi.fn()}
          onInformarEnvio={onInformarEnvio}
        />,
      );
    });

    await digitarRastreio("AB12");
    const enviar = botao("Enviar");
    await act(async () => {
      enviar?.click();
    });
    expect(onInformarEnvio).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "Digite o código de rastreio",
    );

    await digitarRastreio("AB12345");
    await act(async () => {
      botao("Enviar")?.click();
    });
    expect(onInformarEnvio).toHaveBeenCalledExactlyOnceWith("d-1", "AB12345");
  });

  it("CONTROLE: erro/rejeição em onCancelar solta a trava no finally e permite tentar de novo", async () => {
    const { DevolucaoDoPedidoCard } = await import(
      "@/components/devolucao/DevolucaoDoPedidoCard"
    );
    const onCancelar = vi
      .fn()
      .mockRejectedValueOnce(new Error("Falha inesperada"))
      .mockResolvedValueOnce({ ok: true });
    await act(async () => {
      raiz.render(
        <DevolucaoDoPedidoCard
          atual={criarDevolucao({ status: "solicitada" })}
          anteriores={[]}
          enderecoDaLoja={null}
          horarioDaLoja={null}
          onCancelar={onCancelar}
          onInformarEnvio={vi.fn()}
        />,
      );
    });

    await act(async () => {
      botao("Cancelar devolução")?.click();
    });
    const rejeicoes: unknown[] = [];
    const capturar = (err: unknown) => {
      rejeicoes.push(err);
    };
    process.on("unhandledRejection", capturar);
    try {
      await act(async () => {
        botao("Sim, cancelar")?.click();
        for (let i = 0; i < 10; i++) await Promise.resolve();
      });
    } finally {
      process.off("unhandledRejection", capturar);
    }
    expect(rejeicoes).toHaveLength(1);

    await act(async () => {
      botao("Cancelar devolução")?.click();
    });
    await act(async () => {
      botao("Sim, cancelar")?.click();
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });

    expect(onCancelar).toHaveBeenCalledTimes(2);
  });
});
