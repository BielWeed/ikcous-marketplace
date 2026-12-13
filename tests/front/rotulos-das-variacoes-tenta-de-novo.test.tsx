// @vitest-environment jsdom
//
// Sinal fraco: a leitura do catálogo falha uma vez e os ids continuam os mesmos.
// Sem nova tentativa o cartão do pedido ficaria sem cor/tamanho até sair da
// tela. Relê quando a rede volta ou a lista é recarregada — e só se falhou.
// Dados inventados.
import { useRotulosDasVariacoes } from "@/hooks/useRotulosDasVariacoes";
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface Resposta {
  data: unknown;
  error: unknown;
}

const banco = vi.hoisted(() => ({
  consultas: vi.fn<() => Promise<Resposta>>(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({ select: () => ({ in: () => banco.consultas() }) }),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let raiz: Root;
let hospedeiro: HTMLDivElement;
let ultimo: Record<string, string>;

type Itens = Parameters<typeof useRotulosDasVariacoes>[0];

function Sonda({ itens }: { itens: Itens }) {
  const valor = useRotulosDasVariacoes(itens);
  useEffect(() => {
    ultimo = valor;
  });
  return null;
}

/** Cada chamada devolve um array NOVO com os mesmos ids: é a lista recarregada. */
const lista = (): Itens => [{ id: "linha-1", variantId: "var-m" }];

async function renderizar(itens: Itens) {
  await act(async () => {
    raiz.render(<Sonda itens={itens} />);
  });
}
async function redeVoltou() {
  await act(async () => {
    window.dispatchEvent(new Event("online"));
  });
}

const certa = () =>
  Promise.resolve({
    data: [{ id: "var-m", name: "Tamanho", value: "M" }],
    error: null,
  });

const falhas: Array<[string, () => Promise<Resposta>]> = [
  ["erro", () => Promise.resolve({ data: null, error: { message: "x" } })],
  ["rede caída", () => Promise.reject(new TypeError("Failed to fetch"))],
  ["sem dados", () => Promise.resolve({ data: null, error: null })],
];

beforeEach(() => {
  banco.consultas.mockReset();
  banco.consultas.mockImplementation(certa);
  ultimo = {};
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
});

describe("useRotulosDasVariacoes: leitura que falhou é tentada de novo", () => {
  it.each(falhas)("%s: a lista recarregada relê", async (_nome, falha) => {
    banco.consultas.mockImplementationOnce(falha);
    await renderizar(lista());
    expect(ultimo).toEqual({});
    expect(banco.consultas).toHaveBeenCalledTimes(1);

    await renderizar(lista());

    expect(banco.consultas).toHaveBeenCalledTimes(2);
    expect(ultimo).toEqual({ "linha-1": "Tamanho M" });
  });

  it.each(falhas)("%s: a rede voltando relê", async (_nome, falha) => {
    banco.consultas.mockImplementationOnce(falha);
    const itens = lista();
    await renderizar(itens);

    await redeVoltou();

    expect(banco.consultas).toHaveBeenCalledTimes(2);
    expect(ultimo).toEqual({ "linha-1": "Tamanho M" });
  });

  it("falhando sempre, é uma leitura por gatilho: não entra em laço", async () => {
    banco.consultas.mockImplementation(falhas[0][1]);
    const itens = lista();
    await renderizar(itens);
    await renderizar(itens);
    expect(banco.consultas).toHaveBeenCalledTimes(1);

    await redeVoltou();
    expect(banco.consultas).toHaveBeenCalledTimes(2);

    await renderizar(lista());
    expect(banco.consultas).toHaveBeenCalledTimes(3);
  });

  it("depois de ler certo, nem recarga da lista nem rede relêem", async () => {
    await renderizar(lista());
    await renderizar(lista());
    await redeVoltou();

    expect(banco.consultas).toHaveBeenCalledTimes(1);
    expect(ultimo).toEqual({ "linha-1": "Tamanho M" });
  });
});
