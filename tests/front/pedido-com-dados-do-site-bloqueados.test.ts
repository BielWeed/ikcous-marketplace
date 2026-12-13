// @vitest-environment jsdom
//
// Com os dados do site bloqueados ("Bloquear todos os cookies") o próprio ACESSO
// a `localStorage`/`sessionStorage` lança. A chave que impede o pedido repetido
// e a cópia do envio sem resposta viviam só na tela do checkout: a resposta se
// perdia, a cliente saía e voltava, o pedido ia com chave nova e a loja recebia
// dois. Agora as duas ficam na cópia em memória enquanto a página está aberta.
import {
  esquecerDaMemoriaDaSessao,
  esquecerDaMemoriaDoLocal,
} from "@/lib/armazenamento-seguro";
import {
  armazenamentoDaChaveDoPedido,
  criarGerenciadorDeChave,
  esquecerChaveDoPedidoDe,
  haChaveDoPedidoVigente,
} from "@/lib/chave-do-pedido";
import {
  type PedidoCongelado,
  guardarPedidoSemResposta,
  lerPedidoSemResposta,
  limparPedidoSemResposta,
} from "@/lib/pedido-sem-resposta";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let sequencia = 0;

/** Um gerente novo é o que a tela cria quando a cliente sai e volta. */
function voltarAoCheckout(dono: string | null) {
  return criarGerenciadorDeChave(
    armazenamentoDaChaveDoPedido(),
    () => `chave-${++sequencia}`,
    { dono },
  );
}

function bloquearDadosDoSite() {
  for (const nome of ["localStorage", "sessionStorage"] as const) {
    // O `stubGlobal` guarda o descritor original para o `unstubAllGlobals`.
    vi.stubGlobal(nome, undefined);
    Object.defineProperty(globalThis, nome, {
      configurable: true,
      get() {
        throw new DOMException("The operation is insecure.", "SecurityError");
      },
    });
  }
}

/** Aparelho cheio: o acesso funciona e a gravação lança. */
function encherOAparelho() {
  for (const nome of ["localStorage", "sessionStorage"] as const) {
    vi.stubGlobal(nome, {
      getItem: () => null,
      setItem: () => {
        throw new DOMException("cheio", "QuotaExceededError");
      },
      removeItem: () => {},
    });
  }
}

const pedido: PedidoCongelado = {
  orderData: { idempotencyKey: "chave-original", items: [] },
  ehOnline: false,
  metodoOnline: "pix",
  itens: [],
  valor: 100,
  cpfParaRpc: undefined,
  contaEsperada: null,
  semConta: true,
};

beforeEach(() => {
  sequencia = 0;
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  esquecerDaMemoriaDoLocal(() => true);
  esquecerDaMemoriaDaSessao(() => true);
});

describe.each([
  ["dados do site bloqueados", bloquearDadosDoSite],
  ["aparelho cheio", encherOAparelho],
])("chave do pedido com %s", (_caso, estragar) => {
  beforeEach(() => estragar());

  it.each([null, "user-a"])(
    "sair e voltar ao checkout repete a chave (dono %s)",
    (dono) => {
      const primeira = voltarAoCheckout(dono).chavePara("compra");

      expect(voltarAoCheckout(dono).chavePara("compra")).toBe(primeira);
      expect(haChaveDoPedidoVigente(dono)).toBe(true);
    },
  );

  it("outra conta e o visitante na mesma aba NÃO herdam a chave", () => {
    const deA = voltarAoCheckout("user-a").chavePara("compra");

    expect(voltarAoCheckout("user-b").chavePara("compra")).not.toBe(deA);
    expect(voltarAoCheckout(null).chavePara("compra")).not.toBe(deA);
    // E a de A continua sendo a de A.
    expect(voltarAoCheckout("user-a").chavePara("compra")).toBe(deA);
  });

  it("a troca direta de conta esquece a chave de quem saiu", () => {
    const deA = voltarAoCheckout("user-a").chavePara("compra");

    esquecerChaveDoPedidoDe("user-a");

    expect(haChaveDoPedidoVigente("user-a")).toBe(false);
    expect(voltarAoCheckout("user-a").chavePara("compra")).not.toBe(deA);
  });

  it("pedido concluído não é reaproveitado, e o recibo é visto ao voltar", () => {
    const gerente = voltarAoCheckout("user-a");
    const primeira = gerente.chavePara("compra");

    gerente.concluir("compra", "12ABCD", primeira);

    expect(haChaveDoPedidoVigente("user-a")).toBe(false);
    expect(voltarAoCheckout("user-a").prepararEnvio("compra")).toMatchObject({
      recibo: { numero: "12ABCD", chave: primeira },
    });
    expect(voltarAoCheckout("user-a").chavePara("compra")).not.toBe(primeira);
  });
});

it("armazenamento normal: a chave vai para o localStorage, sem cópia à parte", () => {
  const primeira = voltarAoCheckout("user-a").chavePara("compra");
  const cru = localStorage.getItem("ikcous-chave-do-pedido:user-a");
  expect(JSON.parse(cru ?? "{}").chave).toBe(primeira);

  // Apagada do aparelho (outra aba concluiu), nenhuma cópia a ressuscita.
  localStorage.removeItem("ikcous-chave-do-pedido:user-a");
  expect(voltarAoCheckout("user-a").chavePara("compra")).not.toBe(primeira);
});

describe.each([
  ["dados do site bloqueados", bloquearDadosDoSite],
  ["aparelho cheio", encherOAparelho],
])("pedido sem resposta com %s", (_caso, estragar) => {
  beforeEach(() => estragar());

  it("a visitante que sai e volta reencontra a mesma compra, até ela ser limpa", () => {
    guardarPedidoSemResposta(pedido);

    expect(lerPedidoSemResposta(null)?.orderData.idempotencyKey).toBe(
      "chave-original",
    );

    limparPedidoSemResposta();
    expect(lerPedidoSemResposta(null)).toBeNull();
  });

  it("a conta que entra na mesma aba não lê o pedido, e ele é apagado", () => {
    guardarPedidoSemResposta(pedido);

    expect(lerPedidoSemResposta("user-b")).toBeNull();
    expect(lerPedidoSemResposta(null)).toBeNull();
  });
});
