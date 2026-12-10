// @vitest-environment jsdom
//
// Balcão — busca de cliente que termina sem achar ninguém não pode ficar muda:
// diz "Nenhum cliente encontrado" (só da rodada atual; nunca durante a
// digitação, durante a espera nem quando a busca deu erro).
import {
  ClienteDaVenda,
  type LinhaDeClienteEncontrado,
  type PaginaDeClientesEncontrados,
} from "@/components/admin/pdv/ClienteDaVenda";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let raiz: Root;
let hospedeiro: HTMLDivElement;
const buscar = vi.fn();
const FRASE = "Nenhum cliente encontrado";

beforeEach(async () => {
  vi.resetAllMocks();
  buscar.mockResolvedValue({ clientes: [], total: 0 });
  vi.spyOn(console, "error").mockImplementation(() => {});
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
  await act(async () => {
    raiz.render(
      <ClienteDaVenda
        cliente={{ tipo: "sem_cliente" }}
        despachar={vi.fn()}
        buscarClientes={buscar}
      />,
    );
  });
});
afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
  vi.restoreAllMocks();
});
async function digitar(valor: string) {
  const campo = hospedeiro.querySelector("input")!;
  await act(async () => {
    campo.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(campo, valor);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    campo.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
}

it("loja sem clientes cadastrados mostra texto próprio da lista vazia ao abrir", () => {
  expect(buscar).toHaveBeenCalledWith("");
  expect(hospedeiro.textContent).toContain("Nenhum cliente cadastrado ainda");
  expect(hospedeiro.textContent).not.toContain(FRASE);
});

it("busca que volta vazia mostra 'Nenhum cliente encontrado' e aponta o cliente avulso", async () => {
  buscar.mockResolvedValueOnce({ clientes: [], total: 0 });
  await digitar("Zuleica");
  expect(buscar).toHaveBeenCalledWith("Zuleica");
  expect(hospedeiro.textContent).toContain(FRASE);
  expect(hospedeiro.textContent).toContain("Cliente avulso");
});

it("não aparece enquanto a busca está esperando a resposta", async () => {
  buscar.mockReturnValueOnce(new Promise(() => {}));
  await digitar("Zuleica");
  expect(hospedeiro.textContent).toContain("Buscando…");
  expect(hospedeiro.textContent).not.toContain(FRASE);
});

it("não aparece quando a busca deu erro e oferece 'Tentar de novo'", async () => {
  buscar.mockRejectedValueOnce(new Error("rede"));
  await digitar("Zuleica");
  expect(hospedeiro.textContent).toContain("Não foi possível buscar");
  expect(hospedeiro.textContent).toContain("Tentar de novo");
  expect(hospedeiro.textContent).not.toContain(FRASE);
});

it("com 1 letra já filtra direto e mostra 'Nenhum cliente encontrado' quando não há resultado", async () => {
  buscar.mockClear();
  buscar.mockResolvedValueOnce({ clientes: [], total: 0 });
  await digitar("z");
  expect(buscar).toHaveBeenCalledWith("z");
  expect(hospedeiro.textContent).toContain(FRASE);
});

it("some quando a busca seguinte acha alguém", async () => {
  buscar.mockResolvedValueOnce({ clientes: [], total: 0 });
  await digitar("Zuleica");
  expect(hospedeiro.textContent).toContain(FRASE);
  const achada: LinhaDeClienteEncontrado = {
    id: "1",
    full_name: "Maria",
    email: null,
    phone: "11999999999",
  };
  buscar.mockResolvedValueOnce({ clientes: [achada], total: 1 });
  await digitar("Maria");
  expect(hospedeiro.textContent).not.toContain(FRASE);
  expect(hospedeiro.textContent).toContain("Maria");
});

it("a resposta vazia de uma rodada velha não mostra a frase por engano", async () => {
  let resolver!: (r: PaginaDeClientesEncontrados) => void;
  buscar.mockReturnValueOnce(
    new Promise((resolve) => {
      resolver = resolve;
    }),
  );
  const achada: LinhaDeClienteEncontrado = {
    id: "1",
    full_name: "Maria",
    email: null,
    phone: "11999999999",
  };
  buscar.mockResolvedValueOnce({ clientes: [achada], total: 1 });
  await digitar("Zu");
  await digitar("");
  await act(async () => {
    resolver({ clientes: [], total: 0 });
  });
  expect(hospedeiro.textContent).not.toContain(FRASE);
  expect(hospedeiro.textContent).toContain("Maria");
});
