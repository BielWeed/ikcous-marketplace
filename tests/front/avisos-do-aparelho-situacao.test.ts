// @vitest-environment jsdom
//
// A tabela de decisão do cartão "este aparelho não recebe aviso de pedido
// novo" (`src/lib/avisos-do-aparelho.ts`): QUAL cartão mostrar para cada
// combinação de suporte, permissão, inscrição e instalação — e o "Agora não"
// de 7 dias. A tela só desenha o que esta função manda.
import {
  CHAVE_DO_ADIAMENTO_DOS_AVISOS,
  type EntradaDaSituacao,
  PASSOS_PARA_INSTALAR_NO_IOS,
  PASSOS_PARA_INSTALAR_NO_IOS_DA_CLIENTE,
  PRAZO_DO_ADIAMENTO_DOS_AVISOS_MS,
  adiamentoEstaValendo,
  adiarOsAvisos,
  esquecerAdiamentoDosAvisos,
  lerAdiamentoDosAvisos,
  passosParaLiberarOsAvisos,
  situacaoDosAvisos,
} from "@/lib/avisos-do-aparelho";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const BASE: EntradaDaSituacao = {
  sondado: true,
  isSupported: true,
  permission: "default",
  temInscricao: false,
  ehApple: false,
  instalado: false,
};

describe("situacaoDosAvisos", () => {
  it.each([
    ["sonda em andamento: não se sabe nada", { sondado: false }, "sondando"],
    [
      "inscrito com permissão: ligado",
      { permission: "granted", temInscricao: true },
      "ligados",
    ],
    [
      "inscrito mas a permissão foi revogada: não entrega nada",
      { permission: "denied", temInscricao: true },
      "bloqueado",
    ],
    [
      "permissão dada e inscrição perdida (Sair e Entrar): dá para ligar de novo",
      { permission: "granted", temInscricao: false },
      "ligar",
    ],
    ["nunca perguntou: dá para ligar", { permission: "default" }, "ligar"],
    ["escolheu Bloquear", { permission: "denied" }, "bloqueado"],
    ["navegador sem push", { isSupported: false }, "sem-suporte"],
    [
      "iPhone na aba do Safari: só com o app instalado",
      { ehApple: true, instalado: false, isSupported: false },
      "instalar-no-ios",
    ],
    [
      "iPhone na aba, mesmo que o navegador dissesse que suporta",
      { ehApple: true, instalado: false, isSupported: true },
      "instalar-no-ios",
    ],
    [
      "iPhone com o app instalado: liga com um toque",
      { ehApple: true, instalado: true },
      "ligar",
    ],
    [
      "iPhone instalado mas antigo demais para aviso: o caminho é atualizar o iOS",
      { ehApple: true, instalado: true, isSupported: false },
      "ios-antigo",
    ],
    [
      "Android instalado sem inscrição: liga",
      { ehApple: false, instalado: true },
      "ligar",
    ],
  ] as [string, Partial<EntradaDaSituacao>, string][])(
    "%s",
    (_nome, ajuste, esperado) => {
      expect(situacaoDosAvisos({ ...BASE, ...ajuste })).toBe(esperado);
    },
  );
});

describe("passos escritos para quem não é do ramo", () => {
  it.each([
    ["painel", PASSOS_PARA_INSTALAR_NO_IOS],
    ["loja", PASSOS_PARA_INSTALAR_NO_IOS_DA_CLIENTE],
  ])(
    "o guia do iPhone (%s) orienta a abrir como app da web",
    (_guia, passos) => {
      expect(passos.join(" ")).toContain("Compartilhar");
      const adicionar = passos.indexOf("Escolha Adicionar à Tela de Início.");
      expect(adicionar).toBeGreaterThanOrEqual(0);
      expect(passos[adicionar + 1]).toBe(
        "Se aparecer «Abrir como App da Web», deixe a opção ligada e toque em «Adicionar».",
      );
    },
  );

  // O app instalado no iPhone não herda a sessão do Safari: sem este aviso a
  // lojista cai deslogada e procura um "Acessar painel" que não aparece.
  it("o último passo do painel manda entrar de novo com e-mail e senha", () => {
    expect(PASSOS_PARA_INSTALAR_NO_IOS.at(-1)).toBe(
      "Abra o app pelo novo ícone, entre de novo com o mesmo e-mail e senha, toque em Perfil e depois em Acessar painel.",
    );
  });

  it("cada lugar tem o seu caminho, e o do app instalado leva o nome da loja", () => {
    const aba = passosParaLiberarOsAvisos(
      { instalado: false, ehApple: false },
      "Loja X",
    );
    const android = passosParaLiberarOsAvisos(
      { instalado: true, ehApple: false },
      "Loja X",
    );
    const apple = passosParaLiberarOsAvisos(
      { instalado: true, ehApple: true },
      "Loja X",
    );

    expect(aba.join(" ")).toContain("Permissões");
    expect(aba.join(" ")).not.toContain("Loja X");
    expect(android.join(" ")).toContain("Apps");
    expect(android.join(" ")).toContain("Loja X");
    expect(apple.join(" ")).toContain("Ajustes");
    expect(apple.join(" ")).toContain("Loja X");
    expect(new Set([aba[0], android[0], apple[0]]).size).toBe(3);
  });

  it("guia do app instalado fora do iOS inclui o caminho para liberar no computador", () => {
    const passos = passosParaLiberarOsAvisos(
      { instalado: true, ehApple: false },
      "Loja X",
    );
    expect(passos).toEqual(
      expect.arrayContaining([
        expect.stringMatching(
          /^No computador:.*Configurações do site.*Notificações.*Permitir/,
        ),
      ]),
    );
  });

  it("o último passo manda VOLTAR e ligar — não promete que o cartão some sozinho", () => {
    for (const onde of [
      { instalado: false, ehApple: false },
      { instalado: true, ehApple: false },
      { instalado: true, ehApple: true },
    ]) {
      const passos = passosParaLiberarOsAvisos(onde, "Loja X");
      const ultimo = passos.at(-1) ?? "";
      expect(ultimo).toContain("volte aqui");
      expect(ultimo).toContain("Ligar avisos neste aparelho");
      expect(passos.join(" ")).not.toContain("some sozinho");
    }
  });
});

describe("o adiamento (Agora não)", () => {
  beforeEach(() => {
    localStorage.clear();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("vale por 7 dias: grava a data e o relógio decide", () => {
    expect(PRAZO_DO_ADIAMENTO_DOS_AVISOS_MS).toBe(7 * 24 * 60 * 60 * 1000);
    const ate = adiarOsAvisos(1_000);
    expect(ate).toBe(1_000 + PRAZO_DO_ADIAMENTO_DOS_AVISOS_MS);
    expect(lerAdiamentoDosAvisos()).toBe(ate);
    expect(adiamentoEstaValendo(ate, ate - 1)).toBe(true);
    expect(adiamentoEstaValendo(ate, ate)).toBe(false);
  });

  it("relógio corrigido não mantém o Agora não gravado mais de sete dias no futuro", () => {
    const agora = 1_700_000_000_000;
    const relogio = vi
      .spyOn(Date, "now")
      .mockReturnValue(agora + 30 * 24 * 60 * 60_000);
    adiarOsAvisos(Date.now());

    relogio.mockReturnValue(agora);
    expect(adiamentoEstaValendo(lerAdiamentoDosAvisos(), Date.now())).toBe(
      false,
    );
    expect(
      adiamentoEstaValendo(agora + PRAZO_DO_ADIAMENTO_DOS_AVISOS_MS, agora),
    ).toBe(true);
    expect(
      adiamentoEstaValendo(agora + PRAZO_DO_ADIAMENTO_DOS_AVISOS_MS + 1, agora),
    ).toBe(false);
  });

  it("sem registro, ou com lixo gravado, não há adiamento", () => {
    expect(lerAdiamentoDosAvisos()).toBeNull();
    localStorage.setItem(CHAVE_DO_ADIAMENTO_DOS_AVISOS, "talvez");
    expect(lerAdiamentoDosAvisos()).toBeNull();
    expect(adiamentoEstaValendo(null, 5)).toBe(false);
  });

  it("esquecer o adiamento apaga a chave, e sem armazenamento não lança", () => {
    adiarOsAvisos(1_000);
    esquecerAdiamentoDosAvisos();
    expect(lerAdiamentoDosAvisos()).toBeNull();
    expect(localStorage.getItem(CHAVE_DO_ADIAMENTO_DOS_AVISOS)).toBeNull();

    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("bloqueado");
    });
    expect(() => esquecerAdiamentoDosAvisos()).not.toThrow();
  });

  it("armazenamento bloqueado não lança", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("bloqueado");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("bloqueado");
    });
    expect(lerAdiamentoDosAvisos()).toBeNull();
    expect(() => adiarOsAvisos(10)).not.toThrow();
  });
});
