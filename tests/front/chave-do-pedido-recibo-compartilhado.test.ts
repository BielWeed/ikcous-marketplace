import {
  type ArmazenamentoSimples,
  criarGerenciadorDeChave,
  impressaoDaCompra,
} from "@/lib/chave-do-pedido";
import { describe, expect, it } from "vitest";

const compra = {
  items: [{ product_id: "produto-a", quantity: 1 }],
  totalAmount: 100,
  shippingCost: 0,
};
const impressao = impressaoDaCompra(compra);
const outraImpressao = impressaoDaCompra({
  ...compra,
  items: [{ product_id: "produto-b", quantity: 1 }],
});

function abas() {
  const dados = new Map<string, string>();
  let agora = 1_760_000_000_000;
  const armazem: ArmazenamentoSimples = {
    getItem: (k) => dados.get(k) ?? null,
    setItem: (k, v) => void dados.set(k, v),
    removeItem: (k) => void dados.delete(k),
  };
  const opcoes = { dono: "conta-a", agora: () => agora };
  const primeira = criarGerenciadorDeChave(armazem, () => "chave-a", opcoes);
  const segunda = criarGerenciadorDeChave(armazem, () => "chave-b", opcoes);
  // Exercita o efeito observável também na base antiga: nela a confirmação
  // só esquecia a chave e não havia recibo para a outra aba ler.
  const concluir = (chave: string) =>
    primeira.concluir
      ? primeira.concluir(impressao, "34ABCD", chave)
      : primeira.esquecer();
  return {
    concluir,
    dados,
    primeira,
    segunda,
    armazem,
    opcoes,
    avancar: (ms: number) => {
      agora += ms;
    },
  };
}

describe("chave-do-pedido — recibo recente em outra aba", () => {
  it("identifica a mesma compra e gira a chave quando a cliente confirma", () => {
    const { concluir, dados, primeira, segunda, avancar } = abas();
    const chave = primeira.chavePara(impressao);
    // B já tentou com a mesma chave; ela não pode reutilizá-la depois do Sim.
    expect(segunda.chavePara(impressao)).toBe(chave);
    concluir(chave);
    expect(dados.has("ikcous-chave-do-pedido:conta-a")).toBe(false);
    avancar(5_000);

    const recibo = segunda.lerCompraConcluida?.(impressao) ?? null;
    expect(recibo).toMatchObject({
      numero: "34ABCD",
      concluidaEm: 1_760_000_000_000,
    });
    expect(segunda.prepararEnvio(impressao, recibo ?? undefined)).toEqual({
      chave: "chave-b",
    });
    expect(segunda.lerCompraConcluida?.(impressao) ?? null).toBeNull();
  });

  it("não avisa outra compra, outra conta ou após a janela de dois minutos", () => {
    const { concluir, primeira, segunda, armazem, opcoes, avancar } = abas();
    const chave = primeira.chavePara(impressao);
    concluir(chave);
    const outraConta = criarGerenciadorDeChave(armazem, undefined, {
      ...opcoes,
      dono: "conta-b",
    });

    expect(segunda.lerCompraConcluida?.(outraImpressao) ?? null).toBeNull();
    expect(outraConta.lerCompraConcluida?.(impressao) ?? null).toBeNull();
    avancar(120_000);
    expect(segunda.lerCompraConcluida?.(impressao) ?? null).toBeNull();
  });

  it("não bloqueia a compra se ler o armazenamento lançar", () => {
    const { concluir, primeira, segunda, armazem } = abas();
    const chave = primeira.chavePara(impressao);
    concluir(chave);
    armazem.getItem = () => {
      throw new Error("armazenamento bloqueado");
    };

    expect(segunda.lerCompraConcluida?.(impressao) ?? null).toBeNull();
    expect(segunda.chavePara(impressao)).toBe("chave-b");
  });

  it("a outra aba não gira chave se a conclusão cair entre as duas leituras", () => {
    const { concluir, primeira, segunda, armazem } = abas();
    const chave = primeira.chavePara(impressao);
    const ler = armazem.getItem;
    let concluiu = false;
    armazem.getItem = (k) => {
      const valorAntesDaConclusao = ler(k);
      if (k === "ikcous-pedido-concluido:conta-a" && !concluiu) {
        concluiu = true;
        concluir(chave);
      }
      return valorAntesDaConclusao;
    };

    // O primeiro desenho lia o recibo (ainda ausente) e só depois procurava
    // a chave (já apagada). Para não duplicar, vale a chave vista primeiro.
    const envio = segunda.prepararEnvio
      ? segunda.prepararEnvio(impressao)
      : (segunda.lerCompraConcluida(impressao) ?? {
          chave: segunda.chavePara(impressao),
        });
    expect(concluiu).toBe(true);
    expect(envio).toEqual({ chave: "chave-a" });
  });

  it("uma resposta tardia não apaga a chave da compra nova de outra aba", () => {
    const { concluir, primeira, segunda, armazem, opcoes } = abas();
    const chave = primeira.chavePara(impressao);
    expect(segunda.chavePara(outraImpressao)).toBe("chave-b");
    concluir(chave);
    const terceira = criarGerenciadorDeChave(armazem, () => "chave-c", opcoes);

    expect(terceira.chavePara(outraImpressao)).toBe("chave-b");
  });
});
