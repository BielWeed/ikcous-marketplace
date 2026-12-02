// @vitest-environment jsdom
//
// EDITAR COM A TELA VELHA: SALVAR SEM MEXER NO PRINCIPAL NÃO O DEVOLVE (r84-b).
//
// O formulário de edição só manda `is_default` quando a cliente mexeu no botão
// "Endereço principal" (ver address-form-principal-so-vai-se-a-pessoa-mexeu).
// Aqui, o lado do gancho: uma edição SEM `is_default` não toca na marca no
// banco -- e, se outro aparelho mudou o principal desde a última leitura, a
// lista deste aparelho se reconcilia com o servidor (senão ficaria sem
// principal, ou com dois, até a próxima leitura). O "outro aparelho" é
// simulado mexendo no dublê do banco DIRETAMENTE.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useAddresses } from "@/hooks/useAddresses";

const banco = vi.hoisted(() => ({
  linhas: [] as Array<Record<string, unknown>>,
  contador: 0,
  falharLeitura: false,
  operacoes: [] as Array<{ op: string; payload?: unknown; filtros: unknown }>,
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "conta-a" } }),
}));

const avisos = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: avisos }));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: {}, isLoaded: true }),
}));

vi.mock("@/lib/supabase", () => {
  const ordenadas = () =>
    [...banco.linhas].sort((a, b) => {
      if (a.is_default !== b.is_default) return a.is_default ? -1 : 1;
      return (b.created_at as number) - (a.created_at as number);
    });
  // Gatilho handle_default_address: linha principal desmarca as outras.
  const aplicarGatilho = (linha: Record<string, unknown>) => {
    if (!linha.is_default) return;
    for (const outra of banco.linhas) {
      if (outra !== linha) outra.is_default = false;
    }
  };
  const consulta = (op: string, payload?: unknown) => {
    const filtros = new Map<string, unknown>();
    let aceitarComplementoVazio = false;
    const executar = () => {
      banco.operacoes.push({
        op,
        payload,
        filtros: Object.fromEntries(filtros),
      });
      const casa = (l: Record<string, unknown>) =>
        [...filtros].every(([k, v]) => Reflect.get(l, k) === v) &&
        (!aceitarComplementoVazio ||
          l.complement === null ||
          l.complement === "");
      if (op === "select") {
        if (banco.falharLeitura) {
          return { data: null, error: { message: "rede caiu" } };
        }
        return { data: ordenadas().filter(casa), error: null };
      }
      if (op === "update") {
        const alvo = banco.linhas.filter(casa);
        for (const l of alvo) {
          Object.assign(l, payload);
          aplicarGatilho(l);
        }
        return { data: alvo, error: null };
      }
      banco.linhas = banco.linhas.filter((l) => !casa(l));
      return { data: null, error: null };
    };
    const cadeia: any = {
      is: (k: string, v: null) => {
        filtros.set(k, v);
        return cadeia;
      },
      eq: (k: string, v: unknown) => {
        if (v === null) throw new Error("NULL requer is, não eq");
        filtros.set(k, v);
        return cadeia;
      },
      or: (expressao: string) => {
        if (expressao !== "complement.is.null,complement.eq.") {
          throw new Error(`Filtro OR inesperado: ${expressao}`);
        }
        aceitarComplementoVazio = true;
        return cadeia;
      },
      order: () => cadeia,
      select: () => cadeia,
      single: async () => {
        const r = executar();
        return { data: r.data?.[0] ?? null, error: r.error };
      },
      // biome-ignore lint/suspicious/noThenProperty: mock do query builder thenable do Supabase
      then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) =>
        Promise.resolve(executar()).then(ok, ko),
    };
    return cadeia;
  };
  return {
    supabase: {
      from: () => ({
        select: () => consulta("select"),
        update: (p: unknown) => consulta("update", p),
        delete: () => consulta("delete"),
      }),
    },
  };
});

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type Hook = ReturnType<typeof useAddresses>;

const base = {
  user_id: "conta-a",
  recipient_name: "Ana",
  cep: "38500-001",
  number: "1",
  complement: null,
  neighborhood: "Centro",
  city: "Monte Carmelo",
  state: "MG",
  reference: null,
};

// Do mais antigo ao mais novo: Casa, Trabalho, Mãe.
function semear(...nomes: Array<[string, boolean]>) {
  banco.linhas = nomes.map(([name, is_default]) => ({
    ...base,
    id: `end-${name}`,
    name,
    street: `Rua ${name}`,
    is_default,
    created_at: ++banco.contador,
  }));
}

// O que o OUTRO aparelho faz: grava direto no banco (com o gatilho).
function outroAparelhoMarcaPrincipal(nome: string) {
  for (const l of banco.linhas) l.is_default = l.name === nome;
}

describe("useAddresses — edição sem is_default e a marca de outro aparelho", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let hook: Hook;

  function Sonda() {
    guardar(useAddresses());
    return null;
  }
  function guardar(h: Hook) {
    hook = h;
  }

  beforeEach(async () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    banco.linhas = [];
    banco.contador = 0;
    banco.falharLeitura = false;
    banco.operacoes.length = 0;
    avisos.success.mockClear();
    avisos.error.mockClear();
    localStorage.clear();
    vi.spyOn(console, "error").mockImplementation(() => {});
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
    await act(async () => {
      raiz.render(<Sonda />);
    });
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    localStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const principalNaTela = () =>
    hook.addresses.filter((a) => a.is_default).map((a) => a.name);
  const principalNoBanco = () =>
    banco.linhas.filter((l) => l.is_default).map((l) => l.name);
  const atualizacoes = () => banco.operacoes.filter((o) => o.op === "update");
  const leituras = () => banco.operacoes.filter((o) => o.op === "select");

  async function celularLeAListaDoServidor() {
    await act(async () => {
      await hook.fetchAddresses();
    });
  }

  async function abrirEdicao() {
    const { AddressFormView } = await import(
      "@/views/customer/AddressFormView"
    );
    const onBack = vi.fn();
    await act(async () => {
      raiz.render(
        <>
          <Sonda />
          <AddressFormView addressId="end-Casa" onBack={onBack} />
        </>,
      );
    });
    return onBack;
  }

  const campoNumero = () =>
    hospedeiro.querySelector<HTMLInputElement>("#number")!;

  async function digitarNumero(valor: string) {
    await act(async () => {
      const campo = campoNumero();
      const setter = Object.getOwnPropertyDescriptor(
        globalThis.HTMLInputElement.prototype,
        "value",
      )!.set!;
      setter.call(campo, valor);
      campo.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  async function salvar() {
    await act(async () => {
      hospedeiro
        .querySelector("form")!
        .dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
    });
  }

  it("número corrigido em outro aparelho: salva só o apelido, mas barra outra edição do número", async () => {
    semear(["Casa", true]);
    await celularLeAListaDoServidor();
    const original = { ...hook.addresses[0] };
    banco.linhas[0].number = "100";
    const aoConflitar = vi.fn();
    const confronto = { original, aoConflitar };

    await act(async () => {
      expect(
        await hook.updateAddress("end-Casa", { name: "Minha casa" }, confronto),
      ).toBe(true);
    });

    expect(banco.linhas[0]).toMatchObject({
      name: "Minha casa",
      number: "100",
    });
    expect(aoConflitar).not.toHaveBeenCalled();
    expect(avisos.error).not.toHaveBeenCalled();

    await act(async () => {
      expect(
        await hook.updateAddress("end-Casa", { number: "11" }, confronto),
      ).toBe(false);
    });

    expect(banco.linhas[0].number).toBe("100");
    expect(aoConflitar).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Minha casa", number: "100" }),
    );
    expect(avisos.error).toHaveBeenCalledWith(
      "Este endereço foi alterado em outro aparelho. Revise e salve de novo.",
    );
  });

  it.each(["Ana", null])(
    "recusa gravar um destinatário quando outro aparelho já mudou o original (%s)",
    async (nomeOriginal) => {
      semear(["Casa", true]);
      banco.linhas[0].recipient_name = nomeOriginal;
      await celularLeAListaDoServidor();
      const original = hook.addresses[0];
      banco.linhas[0].recipient_name = "Bia";
      const aoConflitar = vi.fn();

      await act(async () => {
        expect(
          await hook.updateAddress(
            "end-Casa",
            { recipient_name: "Carla" },
            { original, aoConflitar },
          ),
        ).toBe(false);
      });

      expect(banco.linhas[0].recipient_name).toBe("Bia");
      expect(aoConflitar).toHaveBeenCalledWith(
        expect.objectContaining({ recipient_name: "Bia" }),
      );
      expect(avisos.error).toHaveBeenCalledWith(
        "Este endereço foi alterado em outro aparelho. Revise e salve de novo.",
      );
    },
  );

  it("imóvel mudou em outro aparelho: não grava só o complemento do imóvel antigo", async () => {
    semear(["Casa", true]);
    await celularLeAListaDoServidor();
    const original = { ...hook.addresses[0] };
    Object.assign(banco.linhas[0], { street: "Rua Nova", number: "200" });
    const aoConflitar = vi.fn();

    await act(async () => {
      expect(
        await hook.updateAddress(
          "end-Casa",
          { complement: "Bloco 2 ap 31" },
          { original, aoConflitar },
        ),
      ).toBe(false);
    });

    expect(banco.linhas[0]).toMatchObject({
      street: "Rua Nova",
      number: "200",
      complement: null,
    });
    expect(aoConflitar).toHaveBeenCalledWith(
      expect.objectContaining({ street: "Rua Nova", number: "200" }),
    );
  });

  it.each(["", "Bloco antigo"])(
    "não grava o complemento %j por cima da correção do outro aparelho",
    async (complement) => {
      semear(["Casa", true]);
      banco.linhas[0].complement = "Apto 1";
      await celularLeAListaDoServidor();
      const original = hook.addresses[0];
      banco.linhas[0].complement = "Apto 12";
      const aoConflitar = vi.fn();

      await act(async () => {
        expect(
          await hook.updateAddress(
            "end-Casa",
            { complement },
            { original, aoConflitar },
          ),
        ).toBe(false);
      });

      expect(banco.linhas[0].complement).toBe("Apto 12");
      expect(aoConflitar).toHaveBeenCalledWith(
        expect.objectContaining({ complement: "Apto 12" }),
      );
      expect(avisos.error).toHaveBeenCalledWith(
        "Este endereço foi alterado em outro aparelho. Revise e salve de novo.",
      );
      expect(avisos.success).not.toHaveBeenCalled();
    },
  );

  it("troca de CEP com complemento vazio não apaga o complemento que o outro aparelho preencheu", async () => {
    semear(["Casa", true]);
    await celularLeAListaDoServidor();
    const original = hook.addresses[0];
    banco.linhas[0].complement = "Fundos";
    const aoConflitar = vi.fn();

    await act(async () => {
      expect(
        await hook.updateAddress(
          "end-Casa",
          { cep: "38400-000", complement: "" },
          { original, aoConflitar },
        ),
      ).toBe(false);
    });

    expect(banco.linhas[0]).toMatchObject({
      cep: "38500-001",
      complement: "Fundos",
    });
    expect(aoConflitar).toHaveBeenCalledWith(
      expect.objectContaining({ complement: "Fundos" }),
    );
  });

  it.each([
    { antes: null, agora: "" },
    { antes: "", agora: null },
  ])(
    "salva sem conflito quando o complemento só mudou entre vazio e nulo ($antes → $agora)",
    async ({ antes, agora }) => {
      semear(["Casa", true]);
      banco.linhas[0].complement = antes;
      await celularLeAListaDoServidor();
      const original = hook.addresses[0];
      banco.linhas[0].complement = agora;
      const aoConflitar = vi.fn();

      await act(async () => {
        expect(
          await hook.updateAddress(
            "end-Casa",
            { complement: "Apto 12" },
            { original, aoConflitar },
          ),
        ).toBe(true);
      });

      expect(banco.linhas[0].complement).toBe("Apto 12");
      expect(aoConflitar).not.toHaveBeenCalled();
    },
  );

  it("zero linhas atualizadas: não mistura imóveis e mantém a edição aberta com os dados atuais", async () => {
    semear(["Casa", true]);
    const onBack = await abrirEdicao();
    expect(campoNumero().value).toBe("1");

    Object.assign(banco.linhas[0], {
      cep: "38400-000",
      street: "Rua Nova",
      number: "20",
    });
    await digitarNumero("11");
    await salvar();

    expect(banco.linhas[0]).toMatchObject({
      street: "Rua Nova",
      number: "20",
    });
    expect(avisos.error).toHaveBeenCalledWith(
      "Este endereço foi alterado em outro aparelho. Revise e salve de novo.",
    );
    expect(avisos.success).not.toHaveBeenCalled();
    expect(onBack).not.toHaveBeenCalled();
    expect(campoNumero().value).toBe("20");

    await digitarNumero("21");
    await salvar();
    expect(banco.linhas[0].number).toBe("21");
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("imóvel igual: salva só o número, com o imóvel original no filtro", async () => {
    semear(["Casa", true]);
    const onBack = await abrirEdicao();
    await digitarNumero("11");
    await salvar();

    expect(atualizacoes()).toEqual([
      {
        op: "update",
        payload: { number: "11" },
        filtros: {
          id: "end-Casa",
          user_id: "conta-a",
          cep: "38500-001",
          street: "Rua Casa",
          number: "1",
          neighborhood: "Centro",
          city: "Monte Carmelo",
          state: "MG",
          recipient_name: "Ana",
        },
      },
    ]);
    expect(avisos.success).toHaveBeenCalledWith("Endereço atualizado");
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("uma releitura de fundo não rebaseia o número digitado para outro imóvel", async () => {
    semear(["Casa", true]);
    const onBack = await abrirEdicao();
    await digitarNumero("11");
    Object.assign(banco.linhas[0], {
      cep: "38400-000",
      street: "Rua Nova",
      number: "20",
    });
    await celularLeAListaDoServidor();

    await salvar();

    expect(banco.linhas[0].number).toBe("20");
    expect(campoNumero().value).toBe("20");
    expect(avisos.success).not.toHaveBeenCalled();
    expect(onBack).not.toHaveBeenCalled();
  });

  it("o campo original nulo usa IS NULL no filtro, não igualdade", async () => {
    semear(["Casa", true]);
    banco.linhas[0].neighborhood = null;
    banco.linhas[0].recipient_name = null;
    await celularLeAListaDoServidor();
    await act(async () => {
      expect(
        await hook.updateAddress(
          "end-Casa",
          { number: "11" },
          {
            original: hook.addresses[0],
            aoConflitar: vi.fn(),
          },
        ),
      ).toBe(true);
    });
    expect(atualizacoes()[0].filtros).toMatchObject({
      neighborhood: null,
      recipient_name: null,
    });
    expect(banco.linhas[0].number).toBe("11");
  });

  it("o outro aparelho passou o principal de Casa para Mãe: editar Casa (sem is_default) NÃO devolve a marca, e a lista do celular se acerta", async () => {
    semear(["Casa", true], ["Trabalho", false], ["Mãe", false]);
    await celularLeAListaDoServidor();
    expect(principalNaTela()).toEqual(["Casa"]);

    outroAparelhoMarcaPrincipal("Mãe");
    banco.operacoes.length = 0;

    let ok: boolean | undefined;
    await act(async () => {
      ok = await hook.updateAddress("end-Casa", { complement: "Apto 2" });
    });

    expect(ok).toBe(true);
    // O que foi ao banco: só o complemento, sem tocar na marca.
    expect(atualizacoes()).toHaveLength(1);
    expect(atualizacoes()[0].payload).toEqual({ complement: "Apto 2" });
    expect(principalNoBanco()).toEqual(["Mãe"]);
    // A lista do celular não fica sem principal: relê o servidor.
    expect(principalNaTela()).toEqual(["Mãe"]);
    expect(hook.addresses.find((a) => a.name === "Casa")?.complement).toBe(
      "Apto 2",
    );
  });

  it("o outro aparelho fez de Casa (comum aqui) o principal: editar Casa não a desmarca, e a lista do celular não fica com DOIS principais", async () => {
    semear(["Casa", false], ["Trabalho", true]);
    await celularLeAListaDoServidor();
    expect(principalNaTela()).toEqual(["Trabalho"]);

    outroAparelhoMarcaPrincipal("Casa");
    banco.operacoes.length = 0;

    await act(async () => {
      await hook.updateAddress("end-Casa", { complement: "Fundos" });
    });

    expect(principalNoBanco()).toEqual(["Casa"]);
    expect(principalNaTela()).toEqual(["Casa"]);
  });

  it("CONTROLE: nada mudou em outro aparelho -- a edição não relê o servidor e o principal fica", async () => {
    semear(["Casa", true], ["Trabalho", false]);
    await celularLeAListaDoServidor();
    banco.operacoes.length = 0;

    await act(async () => {
      await hook.updateAddress("end-Casa", { complement: "Apto 2" });
    });

    expect(leituras()).toHaveLength(0);
    expect(atualizacoes()).toHaveLength(1);
    expect(principalNoBanco()).toEqual(["Casa"]);
    expect(principalNaTela()).toEqual(["Casa"]);
  });

  it("CONTROLE: a cliente LIGA o principal de propósito (is_default true): a escolha dela vale e as outras se desmarcam", async () => {
    semear(["Casa", true], ["Trabalho", false]);
    await celularLeAListaDoServidor();

    await act(async () => {
      await hook.updateAddress("end-Trabalho", { is_default: true });
    });

    expect(principalNoBanco()).toEqual(["Trabalho"]);
    expect(principalNaTela()).toEqual(["Trabalho"]);
  });

  it("tablet velho: edição só com o complemento NÃO desfaz o número que o celular corrigiu no banco", async () => {
    semear(["Casa", true]);
    await celularLeAListaDoServidor();
    // O celular corrige o número (o tablet ainda acha que é 1).
    banco.linhas[0].number = "100";
    banco.operacoes.length = 0;

    await act(async () => {
      await hook.updateAddress("end-Casa", { complement: "Apto 3" });
    });

    expect(atualizacoes()[0].payload).toEqual({ complement: "Apto 3" });
    expect(banco.linhas[0].number).toBe("100");
    expect(banco.linhas[0].complement).toBe("Apto 3");
  });

  it("edição SEM nenhum campo alterado: não grava nada, e a cliente segue (sucesso)", async () => {
    semear(["Casa", true]);
    await celularLeAListaDoServidor();
    banco.operacoes.length = 0;

    let ok: boolean | undefined;
    await act(async () => {
      ok = await hook.updateAddress("end-Casa", {});
    });

    expect(ok).toBe(true);
    expect(banco.operacoes).toHaveLength(0);
    expect(avisos.error).not.toHaveBeenCalled();
  });

  it("a releitura de acerto falha: a edição vale, sem aviso de erro (a lista guardada segue como antes)", async () => {
    semear(["Casa", true], ["Mãe", false]);
    await celularLeAListaDoServidor();
    outroAparelhoMarcaPrincipal("Mãe");

    banco.falharLeitura = true;
    let ok: boolean | undefined;
    await act(async () => {
      ok = await hook.updateAddress("end-Casa", { complement: "Apto 2" });
    });

    expect(ok).toBe(true);
    expect(avisos.error).not.toHaveBeenCalled();
    expect(avisos.success).toHaveBeenCalledWith("Endereço atualizado");
    expect(principalNoBanco()).toEqual(["Mãe"]);
  });
});
