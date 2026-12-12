// @vitest-environment jsdom
//
// A folha "Dar baixa" numa despesa precisa acompanhar o dia de hoje quando a
// lojista ainda não editou a data: se abriu à noite e voltou no dia seguinte,
// a folha continua limpa e confirma a saída na data nova.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import {
  type Mock,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { chamarBanco } = vi.hoisted(() => ({ chamarBanco: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ supabase: { rpc: chamarBanco } }));

import { BaixarLancamentoFolha } from "@/components/admin/financeiro/FolhasDeLancamento";
import type { AlvoDaBaixa } from "@/components/admin/financeiro/navegacao";
import { useDiaDeSaoPaulo } from "@/hooks/useDiaDeSaoPaulo";
import { CONTA_BANCARIA, type ContaFinanceira } from "@/types/financeiro";

const ID_DESPESA = "11111111-1111-4111-8111-111111111111";
const ANTES_DA_VIRADA = "2026-11-13T02:55:00.000Z"; // 12/11 23h55 em SP
const DEPOIS_DA_VIRADA = "2026-11-13T03:05:00.000Z"; // 13/11 00h05 em SP

const ALVO: AlvoDaBaixa = {
  id: ID_DESPESA,
  descricao: "Conta de energia",
  valor: 320,
  contaId: CONTA_BANCARIA,
  lado: "saida",
  vencimento: "2026-11-12",
};

const CONTAS: ContaFinanceira[] = [
  {
    id: CONTA_BANCARIA,
    nome: "Conta bancária",
    tipo: "banco",
    saldoInicial: 0,
    saldoInicialEm: "2026-01-01",
    ativa: true,
    ordem: 1,
    sistema: false,
    saldo: 1500,
  },
];

function FolhaComRelogio({
  aoSalvar,
  aoMudarSujo,
}: {
  readonly aoSalvar: (mensagem: string) => void;
  readonly aoMudarSujo: (sujo: boolean) => void;
}) {
  const hoje = useDiaDeSaoPaulo();
  return (
    <BaixarLancamentoFolha
      alvo={ALVO}
      hoje={hoje}
      contas={CONTAS}
      aoFechar={vi.fn()}
      aoSalvar={aoSalvar}
      aoMudarSujo={aoMudarSujo}
    />
  );
}

function campoData(): HTMLInputElement {
  const campo = document.getElementById("fin-baixa-data");
  if (!(campo instanceof HTMLInputElement)) {
    throw new Error("Campo de data da baixa não existe");
  }
  return campo;
}

async function digitarData(valor: string) {
  const campo = campoData();
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set?.call(campo, valor);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function confirmar() {
  const botao = [...document.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === "Confirmar baixa",
  );
  if (!botao) throw new Error("Botão Confirmar baixa não existe");
  await act(async () => {
    botao.click();
  });
}

async function virarDiaEVoltarFoco() {
  await act(async () => {
    vi.setSystemTime(new Date(DEPOIS_DA_VIRADA));
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
  });
}

describe("Financeiro — baixa de despesa na virada do dia", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let aoSalvar: Mock<(mensagem: string) => void>;
  let aoMudarSujo: Mock<(sujo: boolean) => void>;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(ANTES_DA_VIRADA));
    chamarBanco.mockReset().mockResolvedValue({
      data: { id: ID_DESPESA, status: "realizado" },
      error: null,
    });
    aoSalvar = vi.fn<(mensagem: string) => void>();
    aoMudarSujo = vi.fn<(sujo: boolean) => void>();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
    await act(async () => {
      raiz.render(
        <FolhaComRelogio aoSalvar={aoSalvar} aoMudarSujo={aoMudarSujo} />,
      );
    });
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    Reflect.deleteProperty(document, "visibilityState");
    vi.useRealTimers();
  });

  it("sem editar data, vira o dia limpa e grava no dia novo", async () => {
    expect(campoData().value).toBe("2026-11-12");
    expect(aoMudarSujo).toHaveBeenLastCalledWith(false);

    await virarDiaEVoltarFoco();

    expect(campoData().value).toBe("2026-11-13");
    expect(campoData().max).toBe("2026-11-13");
    expect(aoMudarSujo).toHaveBeenLastCalledWith(false);
    expect(aoMudarSujo).not.toHaveBeenCalledWith(true);

    await confirmar();

    expect(chamarBanco).toHaveBeenCalledExactlyOnceWith(
      "fin_lancamento_baixar",
      {
        p_id: ID_DESPESA,
        p_data: "2026-11-13",
        p_conta_id: CONTA_BANCARIA,
      },
    );
    expect(aoSalvar).toHaveBeenCalledWith("Pagamento registrado.");
  });

  it("com data editada, preserva a escolha após a virada", async () => {
    await digitarData("2026-11-10");
    expect(aoMudarSujo).toHaveBeenLastCalledWith(true);

    await virarDiaEVoltarFoco();

    expect(campoData().value).toBe("2026-11-10");
    expect(aoMudarSujo).toHaveBeenLastCalledWith(true);

    await confirmar();

    expect(chamarBanco).toHaveBeenCalledExactlyOnceWith(
      "fin_lancamento_baixar",
      {
        p_id: ID_DESPESA,
        p_data: "2026-11-10",
        p_conta_id: CONTA_BANCARIA,
      },
    );
  });
});
