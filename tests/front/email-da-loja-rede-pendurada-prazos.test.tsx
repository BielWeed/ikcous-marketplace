// @vitest-environment jsdom
//
// Defeito 5 (useEmailDaLoja): rede pendurada em status/salvar/testar/remover,
// corpo HTTP pendurado em `lerFalha` e releitura pendurada dentro de `testar`
// não podem travar o carregamento nem os controles da seção indefinidamente.
import {
  PRAZO_ACAO_EMAIL_MS,
  PRAZO_LEITURA_EMAIL_MS,
  type UseEmailDaLoja,
  useEmailDaLoja,
} from "@/hooks/useEmailDaLoja";
import { PRAZO_DE_LER_O_CORPO_DO_ERRO_MS } from "@/lib/prazo-da-requisicao";
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { invokeFalso } = vi.hoisted(() => ({ invokeFalso: vi.fn() }));
vi.mock("@/lib/supabase", () => ({
  supabase: { functions: { invoke: invokeFalso } },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const STATUS_SALVO = {
  usuario: "loja@gmail.com",
  senha_guardada: true,
  ultimo_teste: { ok: true, em: "2026-10-14T12:00:00Z", motivo: null },
  origem: "painel",
  cofre_pronto: true,
  problema: null,
  saude: null,
};

let atual: UseEmailDaLoja;
function Sonda({ aoLer }: { aoLer: (valor: UseEmailDaLoja) => void }) {
  const valor = useEmailDaLoja();
  useEffect(() => {
    aoLer(valor);
  });
  return null;
}

describe("useEmailDaLoja — prazos em rede pendurada", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    invokeFalso.mockReset();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(async () => {
    await act(async () => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function montar() {
    await act(async () => {
      raiz.render(
        <Sonda
          aoLer={(valor) => {
            atual = valor;
          }}
        />,
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  }

  it("abertura (status) pendurada estoura em 20 s, vai para carga 'erro' e recarregar funciona", async () => {
    invokeFalso
      .mockReturnValueOnce(new Promise<never>(() => {}))
      .mockResolvedValueOnce({ data: STATUS_SALVO, error: null });

    await montar();
    expect(atual.carga).toBe("carregando");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(PRAZO_LEITURA_EMAIL_MS - 1);
    });
    expect(atual.carga).toBe("carregando");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(atual.carga).toBe("erro");
    expect(atual.mensagemDeCarga).toContain("tente de novo");

    await act(async () => {
      await atual.recarregar();
    });
    expect(atual.carga).toBe("pronto");
    expect(atual.status?.usuario).toBe("loja@gmail.com");
  });

  it("salvar pendurado estoura em 30 s, libera ocupado com aviso honesto e aceita nova tentativa", async () => {
    invokeFalso
      .mockResolvedValueOnce({ data: STATUS_SALVO, error: null })
      .mockReturnValueOnce(new Promise<never>(() => {}))
      .mockResolvedValueOnce({ data: STATUS_SALVO, error: null });

    await montar();
    let promessa!: ReturnType<UseEmailDaLoja["salvar"]>;
    await act(async () => {
      promessa = atual.salvar("loja@gmail.com", "abcdefghijklmnop");
    });
    expect(atual.ocupado).toBe("salvando");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(PRAZO_ACAO_EMAIL_MS);
    });
    const resultado = await promessa;
    expect(resultado.ok).toBe(false);
    expect(!resultado.ok ? resultado.mensagem : "").toContain(
      "Não dá para saber se o Gmail foi salvo",
    );
    expect(atual.ocupado).toBeNull();

    // A trava foi liberada: nova tentativa roda normalmente.
    let segunda!: Awaited<ReturnType<UseEmailDaLoja["salvar"]>>;
    await act(async () => {
      segunda = await atual.salvar("loja@gmail.com", "abcdefghijklmnop");
    });
    expect(segunda).toEqual({ ok: true });
  });

  it("remover pendurado estoura em 20 s e libera ocupado com aviso honesto", async () => {
    invokeFalso
      .mockResolvedValueOnce({ data: STATUS_SALVO, error: null })
      .mockReturnValueOnce(new Promise<never>(() => {}));

    await montar();
    let promessa!: ReturnType<UseEmailDaLoja["remover"]>;
    await act(async () => {
      promessa = atual.remover();
    });
    expect(atual.ocupado).toBe("removendo");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(PRAZO_LEITURA_EMAIL_MS);
    });
    const resultado = await promessa;
    expect(resultado.ok).toBe(false);
    expect(!resultado.ok ? resultado.mensagem : "").toContain(
      "Não dá para saber se o Gmail foi removido",
    );
    expect(atual.ocupado).toBeNull();
  });

  it("testar pendurado estoura em 30 s e libera ocupado com aviso honesto", async () => {
    invokeFalso
      .mockResolvedValueOnce({ data: STATUS_SALVO, error: null })
      .mockReturnValueOnce(new Promise<never>(() => {}));

    await montar();
    let promessa!: ReturnType<UseEmailDaLoja["testar"]>;
    await act(async () => {
      promessa = atual.testar();
    });
    expect(atual.ocupado).toBe("testando");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(PRAZO_ACAO_EMAIL_MS);
    });
    const resultado = await promessa;
    expect(resultado.ok).toBe(false);
    expect(!resultado.ok ? resultado.mensagem : "").toContain(
      "Não dá para saber se o e-mail de teste saiu",
    );
    expect(atual.ocupado).toBeNull();
  });

  it("testar concluído não fica preso em 'testando' se a releitura silenciosa pendurar", async () => {
    invokeFalso
      .mockResolvedValueOnce({ data: STATUS_SALVO, error: null })
      .mockResolvedValueOnce({ data: { ok: true, motivo: null }, error: null })
      .mockReturnValueOnce(new Promise<never>(() => {}));

    await montar();
    let resultado: Awaited<ReturnType<UseEmailDaLoja["testar"]>> | undefined;
    await act(async () => {
      resultado = await atual.testar();
    });

    expect(resultado).toEqual({ ok: true });
    expect(atual.ocupado).toBeNull();
  });

  it("FunctionsHttpError com corpo pendurado respeita PRAZO_DE_LER_O_CORPO_DO_ERRO_MS e libera ocupado", async () => {
    const corpoPendurado = new ReadableStream<Uint8Array>({
      start() {
        // Nunca fecha o stream: simula cabeçalho 401 entregue com corpo travado.
      },
    });
    invokeFalso
      .mockResolvedValueOnce({ data: STATUS_SALVO, error: null })
      .mockResolvedValueOnce({
        data: null,
        error: {
          name: "FunctionsHttpError",
          message: "Edge Function returned a non-2xx status code",
          context: new Response(corpoPendurado, { status: 401 }),
        },
      });

    await montar();
    let promessa!: ReturnType<UseEmailDaLoja["testar"]>;
    await act(async () => {
      promessa = atual.testar();
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(PRAZO_DE_LER_O_CORPO_DO_ERRO_MS);
    });
    const resultado = await promessa;
    expect(resultado.ok).toBe(false);
    expect(!resultado.ok ? resultado.mensagem : "").toContain(
      "Sua sessão no painel expirou",
    );
    expect(atual.ocupado).toBeNull();
  });
});
