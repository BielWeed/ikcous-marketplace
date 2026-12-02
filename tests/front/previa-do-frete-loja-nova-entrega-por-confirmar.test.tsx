// @vitest-environment jsdom
//
// Loja nova, caça de 02/12/2026: enquanto a lojista não toca "Está certo"
// (`entregaConfirmada === false`), o servidor não oferece a entrega na cidade
// (migration 20261655000000). A prévia "Como fica para o cliente" mostrava a
// linha "Entrega na sua região R$ 10,00, chega em 1 dia" como disponível.
import { PreviaDoFrete } from "@/components/admin/shipping/PreviaDoFrete";
import type { StoreConfig } from "@/types";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function textoDaPrevia(extra: Record<string, unknown>): string {
  const config = {
    originCep: "38400-000",
    localDeliveryEnabled: true,
    localDeliveryFee: 10,
    localDeliveryDays: 1,
    shippingCoverage: "local",
    storeAddress: "Rua A, 10",
    ...extra,
  } as unknown as StoreConfig;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const raiz = createRoot(host);
  act(() => {
    raiz.render(
      <PreviaDoFrete config={config} nomesLigados={[]} pendente={false} />,
    );
  });
  const texto = host.textContent ?? "";
  act(() => raiz.unmount());
  host.remove();
  return texto;
}

describe("prévia do frete: entrega na cidade ainda não confirmada", () => {
  it("entregaConfirmada false: não promete preço nem prazo, diz a verdade", () => {
    const texto = textoDaPrevia({ entregaConfirmada: false });
    expect(texto).toContain("Entrega na sua região");
    expect(texto).toContain(
      'Ainda não aparece para as clientes. Toque em "Está certo" no Início para ligar.',
    );
    expect(texto).not.toContain("R$ 10,00");
    expect(texto).not.toContain("chega em 1 dia");
  });

  it("false: a retirada na loja continua aparecendo (o servidor a oferece)", () => {
    const texto = textoDaPrevia({
      entregaConfirmada: false,
      enabledShippingMethods: ["store-pickup"],
    });
    expect(texto).toContain("Retirar na loja");
    expect(texto).toContain("Entrega na sua região");
  });

  it.each([
    ["confirmada", true],
    ["banco sem a coluna (ausente)", undefined],
  ])("controle, %s: o texto de hoje continua", (_nome, confirmada) => {
    const texto = textoDaPrevia({ entregaConfirmada: confirmada });
    expect(texto).toContain("R$ 10");
    expect(texto).toContain("chega em 1 dia");
    expect(texto).not.toContain("Ainda não aparece para as clientes");
  });

  it("só retirada não ganha o aviso (não há entrega na cidade para confirmar)", () => {
    const texto = textoDaPrevia({
      entregaConfirmada: false,
      localDeliveryEnabled: false,
    });
    expect(texto).not.toContain("Ainda não aparece para as clientes");
  });
});
