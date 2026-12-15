// A RETIRADA ESCOLHIDA SOBREVIVE AO RECARREGAR (sessionStorage) — o módulo
// guarda SÓ o fato "a cliente escolheu retirar" (id, CEP, carrinho, conta,
// hora). Nunca preço: o preço vem sempre da cotação nova.
//
// Os casos de borda são o motivo do arquivo: marca vencida, de outro carrinho,
// de outro CEP, de outra conta, ilegível e sem dono NUNCA restauram.
import { describe, expect, it } from "vitest";

import {
  lerRetiradaEscolhida,
  limparRetiradaDeOutraConta,
  limparRetiradaEscolhida,
  salvarRetiradaEscolhida,
} from "@/lib/retirada-escolhida";

const CHAVE = "ikcous-retirada-escolhida-v1";
const AGORA = 1_800_000_000_000;
const DUAS_HORAS = 2 * 60 * 60 * 1000;

function armazem(inicial?: unknown) {
  const mapa = new Map<string, string>();
  if (inicial !== undefined) {
    mapa.set(
      CHAVE,
      typeof inicial === "string" ? inicial : JSON.stringify(inicial),
    );
  }
  return {
    mapa,
    getItem: (k: string) => mapa.get(k) ?? null,
    setItem: (k: string, v: string) => void mapa.set(k, v),
    removeItem: (k: string) => void mapa.delete(k),
  };
}

const MARCA = {
  opcaoId: "store-pickup",
  cep: "38500000",
  assinatura: "prod-1:1",
  conta: null as string | null,
  gravadoEm: AGORA,
};
const CONTEXTO = { cep: "38500000", assinatura: "prod-1:1", conta: null };

describe("retirada escolhida — gravar e ler", () => {
  it("devolve o id gravado para o mesmo CEP, carrinho e conta", () => {
    const a = armazem();
    salvarRetiradaEscolhida(
      a,
      {
        opcaoId: "store-pickup",
        cep: "38500000",
        assinatura: "prod-1:1",
        conta: null,
      },
      AGORA,
    );
    expect(lerRetiradaEscolhida(a, CONTEXTO, AGORA + 1000)).toBe(
      "store-pickup",
    );
  });

  it("NUNCA guarda preço nem endereço: só id, CEP, assinatura, conta e hora", () => {
    const a = armazem();
    salvarRetiradaEscolhida(
      a,
      {
        opcaoId: "store-pickup",
        cep: "38500000",
        assinatura: "prod-1:1",
        conta: "conta-1",
      },
      AGORA,
    );
    const gravado = JSON.parse(a.mapa.get(CHAVE) ?? "{}") as Record<
      string,
      unknown
    >;
    expect(Object.keys(gravado).sort()).toEqual([
      "assinatura",
      "cep",
      "conta",
      "gravadoEm",
      "opcaoId",
    ]);
  });

  it("sem nada gravado: null", () => {
    expect(lerRetiradaEscolhida(armazem(), CONTEXTO, AGORA)).toBeNull();
  });

  it("limpar apaga a marca", () => {
    const a = armazem(MARCA);
    limparRetiradaEscolhida(a);
    expect(lerRetiradaEscolhida(a, CONTEXTO, AGORA)).toBeNull();
    expect(a.mapa.has(CHAVE)).toBe(false);
  });
});

describe("retirada escolhida — o que NUNCA restaura", () => {
  it("vencida: passou da validade (e a leitura a apaga)", () => {
    const a = armazem(MARCA);
    expect(lerRetiradaEscolhida(a, CONTEXTO, AGORA + DUAS_HORAS)).toBe(
      "store-pickup",
    );
    expect(
      lerRetiradaEscolhida(a, CONTEXTO, AGORA + DUAS_HORAS + 1),
    ).toBeNull();
    expect(a.mapa.has(CHAVE)).toBe(false);
  });

  it("relógio andou para trás (gravada no futuro): não vale", () => {
    const a = armazem({ ...MARCA, gravadoEm: AGORA + 5_000 });
    expect(lerRetiradaEscolhida(a, CONTEXTO, AGORA)).toBeNull();
  });

  it("outro carrinho: não vale, mas a marca fica (a cliente pode voltar ao carrinho de antes)", () => {
    const a = armazem(MARCA);
    expect(
      lerRetiradaEscolhida(a, { ...CONTEXTO, assinatura: "prod-1:2" }, AGORA),
    ).toBeNull();
    expect(a.mapa.has(CHAVE)).toBe(true);
  });

  it("outro CEP: não vale", () => {
    expect(
      lerRetiradaEscolhida(
        armazem(MARCA),
        { ...CONTEXTO, cep: "01001000" },
        AGORA,
      ),
    ).toBeNull();
  });

  it.each([
    ["JSON quebrado", "{nao-e-json"],
    ["não é objeto", "42"],
    ["sem id", { ...MARCA, opcaoId: "" }],
    ["id que não é texto", { ...MARCA, opcaoId: 7 }],
    ["hora que não é número", { ...MARCA, gravadoEm: "ontem" }],
    ["hora zerada", { ...MARCA, gravadoEm: 0 }],
    ["sem dono (marca de antes do campo)", { ...MARCA, conta: undefined }],
  ])("ilegível — %s: null e sem lançar", (_nome, cru) => {
    expect(lerRetiradaEscolhida(armazem(cru), CONTEXTO, AGORA)).toBeNull();
  });

  it("armazenamento que lança: lê e grava sem derrubar a compra", () => {
    const quebrado = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: () => {
        throw new Error("SecurityError");
      },
    };
    expect(() =>
      salvarRetiradaEscolhida(quebrado, { ...MARCA }, AGORA),
    ).not.toThrow();
    expect(lerRetiradaEscolhida(quebrado, CONTEXTO, AGORA)).toBeNull();
    expect(() => limparRetiradaEscolhida(quebrado)).not.toThrow();
  });
});

describe("retirada escolhida — de QUEM é a marca (mesma regra do rascunho)", () => {
  it.each([
    ["mesma conta", "conta-1", "conta-1", true],
    ["outra conta", "conta-1", "conta-2", false],
    ["conta → convidado", "conta-1", null, false],
    ["convidado → conta (entrou no meio da compra)", null, "conta-2", true],
    ["convidado → convidado", null, null, true],
  ])("%s", (_nome, dono, agora, vale) => {
    const a = armazem({ ...MARCA, conta: dono });
    expect(lerRetiradaEscolhida(a, { ...CONTEXTO, conta: agora }, AGORA)).toBe(
      vale ? "store-pickup" : null,
    );
  });

  it("troca de conta apaga a marca de OUTRA conta e preserva a de convidado e a da própria conta nova", () => {
    const deOutra = armazem({ ...MARCA, conta: "conta-1" });
    limparRetiradaDeOutraConta(deOutra, "conta-2");
    expect(deOutra.mapa.has(CHAVE)).toBe(false);

    const deConvidado = armazem({ ...MARCA, conta: null });
    limparRetiradaDeOutraConta(deConvidado, "conta-2");
    expect(deConvidado.mapa.has(CHAVE)).toBe(true);

    const daNova = armazem({ ...MARCA, conta: "conta-2" });
    limparRetiradaDeOutraConta(daNova, "conta-2");
    expect(daNova.mapa.has(CHAVE)).toBe(true);
  });

  it("sair da conta (sem conta nova) apaga a marca de conta; a de convidado fica valendo para convidado", () => {
    const deConta = armazem({ ...MARCA, conta: "conta-1" });
    limparRetiradaDeOutraConta(deConta, null);
    expect(deConta.mapa.has(CHAVE)).toBe(false);

    const semDono = armazem({ ...MARCA, conta: undefined });
    limparRetiradaDeOutraConta(semDono, null);
    expect(semDono.mapa.has(CHAVE)).toBe(false);
  });
});
