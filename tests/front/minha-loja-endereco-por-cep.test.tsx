// @vitest-environment jsdom
//
// EnderecoDaLoja (Minha loja, painel simples §4): a lojista digita o CEP e a
// tela preenche rua, bairro, cidade e UF; falta só o número. Sem ele, não dá
// para salvar e o MOTIVO fica à vista. Com ele, `onMudou` entrega as quatro
// colunas que já existem (originCep, storeAddress, storeCity, storeState).
// Endereço de antes (texto livre) aparece como texto e pede "Confirme pelo
// CEP"; CEP que não existe diz "CEP não encontrado" sem apagar o que estava.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MudancaDoEndereco } from "@/components/admin/minha-loja/EnderecoDaLoja";
import { TIMEOUT_BUSCA_CEP_MS } from "@/hooks/useBuscaCep";

import { pararABuscaDeCep } from "./duble-busca-de-cep";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const ENDERECOS_POR_CEP = new Map<string, Record<string, string>>([
  [
    "01310100",
    {
      logradouro: "Avenida Paulista",
      bairro: "Bela Vista",
      localidade: "São Paulo",
      uf: "SP",
    },
  ],
  [
    // CEP único de cidade pequena: o provedor não tem rua nem bairro.
    "38500000",
    {
      logradouro: "",
      bairro: "",
      localidade: "Monte Carmelo",
      uf: "MG",
    },
  ],
  [
    "13010000",
    {
      logradouro: "Rua Barão de Jaguara",
      bairro: "Centro",
      localidade: "Campinas",
      uf: "SP",
    },
  ],
]);

function instalarProvedorDeCep() {
  const fetchDeCep = vi.fn(async (url: string) => {
    const cep = /(\d{8})/.exec(url)?.[1] ?? "";
    const endereco = ENDERECOS_POR_CEP.get(cep);
    // Cada provedor diz "esse CEP não existe" do seu jeito (provedores-de-cep):
    // ViaCEP com 200 e `erro`; OpenCEP e AwesomeAPI com 404 e um JSON.
    if (!endereco) {
      if (url.includes("viacep")) {
        return new Response(JSON.stringify({ erro: "true" }), { status: 200 });
      }
      const corpo = url.includes("opencep")
        ? { error: true }
        : { code: "not_found" };
      return new Response(JSON.stringify(corpo), { status: 404 });
    }
    return new Response(JSON.stringify(endereco), { status: 200 });
  });
  vi.stubGlobal("fetch", fetchDeCep);
  return fetchDeCep;
}

describe("EnderecoDaLoja — preenche pelo CEP", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let onMudou: ReturnType<typeof vi.fn<(m: MudancaDoEndereco) => void>>;

  beforeEach(() => {
    instalarProvedorDeCep();
    onMudou = vi.fn<(m: MudancaDoEndereco) => void>();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
  });

  async function montar(
    salvo: Partial<{
      originCep: string | null;
      storeAddress: string | null;
      storeCity: string | null;
      storeState: string | null;
    }> = {},
  ) {
    const { EnderecoDaLoja } = await import(
      "@/components/admin/minha-loja/EnderecoDaLoja"
    );
    await act(async () => {
      raiz.render(
        <EnderecoDaLoja
          originCep={salvo.originCep ?? null}
          storeAddress={salvo.storeAddress ?? null}
          storeCity={salvo.storeCity ?? null}
          storeState={salvo.storeState ?? null}
          onMudou={onMudou}
        />,
      );
    });
  }

  const campo = (id: string) =>
    hospedeiro.querySelector(`#${id}`) as HTMLInputElement;

  // LocalBufferedInput entrega o valor depois de 200 ms parado (ou no blur).
  async function digitar(id: string, valor: string) {
    const input = campo(id);
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set;
    await act(async () => {
      input.focus();
      setter?.call(input, valor);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 260));
    });
  }

  async function digitarOCep(cep: string) {
    await digitar("endereco-cep", cep);
    // a busca resolve na fila de promessas
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }

  const ultima = () => onMudou.mock.calls.at(-1)?.[0];

  it("digitar o CEP preenche rua, bairro, cidade e UF", async () => {
    await montar();
    await digitarOCep("01310100");

    expect(campo("endereco-rua").value).toBe("Avenida Paulista");
    expect(campo("endereco-bairro").value).toBe("Bela Vista");
    expect(campo("endereco-cidade").value).toBe("São Paulo");
    expect(campo("endereco-uf").value).toBe("SP");
  });

  it("sem número não dá para salvar e o motivo está à vista", async () => {
    await montar();
    await digitarOCep("01310100");

    expect(hospedeiro.textContent).toContain("Falta o número do endereço");
    expect(ultima()?.valores).toBeNull();
    expect(ultima()?.motivo).toMatch(/número/i);
    // digitou algo (o CEP): a tela está alterada, só não está completa
    expect(ultima()?.alterado).toBe(true);
  });

  it("com o número, onMudou entrega as 4 chaves e o motivo some", async () => {
    await montar();
    await digitarOCep("01310100");
    await digitar("endereco-numero", "1578");

    expect(ultima()?.valores).toEqual({
      originCep: "01310-100",
      storeAddress:
        "Avenida Paulista, 1578 — Bela Vista, São Paulo/SP — CEP 01310-100",
      storeCity: "São Paulo",
      storeState: "SP",
    });
    expect(ultima()?.motivo).toBeNull();
    expect(ultima()?.alterado).toBe(true);
    expect(hospedeiro.textContent).not.toContain("Falta o número");
  });

  it("o complemento entra no texto do endereço", async () => {
    await montar();
    await digitarOCep("01310100");
    await digitar("endereco-numero", "1578");
    await digitar("endereco-complemento", "Sala 12");

    expect(ultima()?.valores?.storeAddress).toBe(
      "Avenida Paulista, 1578, Sala 12 — Bela Vista, São Paulo/SP — CEP 01310-100",
    );
  });

  it("endereço salvo no formato novo vem preenchido e NÃO conta como alterado", async () => {
    await montar({
      originCep: "01310-100",
      storeAddress:
        "Avenida Paulista, 1578 — Bela Vista, São Paulo/SP — CEP 01310-100",
      storeCity: "São Paulo",
      storeState: "SP",
    });

    expect(campo("endereco-cep").value).toBe("01310-100");
    expect(campo("endereco-rua").value).toBe("Avenida Paulista");
    expect(campo("endereco-numero").value).toBe("1578");
    expect(campo("endereco-bairro").value).toBe("Bela Vista");
    expect(campo("endereco-cidade").value).toBe("São Paulo");
    expect(campo("endereco-uf").value).toBe("SP");
    expect(ultima()?.alterado).toBe(false);
    expect(ultima()?.motivo).toBeNull();
    expect(hospedeiro.textContent).not.toContain("Confirme pelo CEP");
  });

  it("endereço antigo (texto livre) aparece como texto, com 'Confirme pelo CEP'", async () => {
    await montar({
      originCep: "38500-000",
      storeAddress: "Rua das Flores, 123 - Centro, perto da praça",
      storeCity: "Monte Carmelo",
      storeState: "MG",
    });

    expect(hospedeiro.textContent).toContain(
      "Rua das Flores, 123 - Centro, perto da praça",
    );
    expect(hospedeiro.textContent).toContain("Confirme pelo CEP");
    // nada mudou ainda: o texto antigo continua valendo até ela confirmar
    expect(ultima()?.alterado).toBe(false);
  });

  it("CEP que não existe diz 'CEP não encontrado' e não apaga o que estava", async () => {
    await montar({
      originCep: "01310-100",
      storeAddress:
        "Avenida Paulista, 1578 — Bela Vista, São Paulo/SP — CEP 01310-100",
      storeCity: "São Paulo",
      storeState: "SP",
    });
    await digitarOCep("99999999");

    expect(hospedeiro.textContent).toContain("CEP não encontrado");
    expect(campo("endereco-rua").value).toBe("Avenida Paulista");
    expect(campo("endereco-bairro").value).toBe("Bela Vista");
    expect(campo("endereco-cidade").value).toBe("São Paulo");
    expect(campo("endereco-uf").value).toBe("SP");
  });

  it("CEP que não existe, com endereço salvo: diz que o que estava preenchido foi mantido", async () => {
    await montar({
      originCep: "01310-100",
      storeAddress:
        "Avenida Paulista, 1578 — Bela Vista, São Paulo/SP — CEP 01310-100",
      storeCity: "São Paulo",
      storeState: "SP",
    });
    await digitarOCep("99999999");

    expect(hospedeiro.textContent).toContain(
      "CEP não encontrado. Confira os números; o que estava preenchido foi mantido.",
    );
    expect(hospedeiro.textContent).not.toContain("preencha rua e cidade");
  });

  it("CEP que não existe, sem endereço salvo: não fala em 'mantido' e manda preencher rua e cidade", async () => {
    await montar();
    await digitarOCep("99999999");

    expect(hospedeiro.textContent).toContain(
      "CEP não encontrado. Se o CEP está certo, preencha rua e cidade abaixo.",
    );
    expect(hospedeiro.textContent).not.toContain("foi mantido");
    // a promessa é verdadeira: os campos estão na tela e aceitam digitação
    expect(campo("endereco-rua")).not.toBeNull();
    expect(campo("endereco-cidade")).not.toBeNull();
    expect(campo("endereco-rua").disabled).toBe(false);
    expect(campo("endereco-cidade").disabled).toBe(false);
  });

  it("CEP que não existe, sem endereço salvo mas com rua já digitada: diz que o que estava preenchido foi mantido", async () => {
    await montar();
    await digitar("endereco-rua", "Rua das Flores");
    await digitarOCep("99999999");

    expect(hospedeiro.textContent).toContain(
      "o que estava preenchido foi mantido",
    );
    expect(hospedeiro.textContent).not.toContain("preencha rua e cidade");
    expect(campo("endereco-rua").value).toBe("Rua das Flores");
  });

  it("avisa, sempre, que as etiquetas do Melhor Envio saem do endereço da conta", async () => {
    await montar();
    expect(hospedeiro.textContent).toContain(
      "as etiquetas saem com o endereço da sua conta Melhor Envio",
    );
    expect(hospedeiro.textContent).toContain("confira se é este mesmo");
  });

  it("CEP salvo de outra cidade que a cadastrada: avisa 'Seu CEP é de Campinas/SP'", async () => {
    await montar({
      originCep: "13010-000",
      storeAddress: null,
      storeCity: "São Paulo",
      storeState: "SP",
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(hospedeiro.textContent).toContain("Seu CEP é de Campinas/SP");
    expect(hospedeiro.textContent).toContain("São Paulo/SP");
  });

  it("CEP e cidade que combinam: nenhum aviso de divergência", async () => {
    await montar({
      originCep: "01310-100",
      storeAddress: null,
      storeCity: "São Paulo",
      storeState: "SP",
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(hospedeiro.textContent).not.toContain("Seu CEP é de");
  });

  // Só focar e sair do campo CEP faz o campo entregar o valor (blur): sem o
  // CEP ter mudado, isso NÃO pode refazer o endereço.
  async function focarESairDoCep() {
    const input = campo("endereco-cep");
    await act(async () => {
      input.focus();
    });
    await act(async () => {
      input.blur();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
  }

  const ENDERECO_DE_CEP_UNICO =
    "Rua das Flores, 123 — Centro, Monte Carmelo/MG — CEP 38500-000";

  it("focar e sair do CEP sem mudar nada NÃO apaga rua e bairro (CEP único, provedor sem rua)", async () => {
    await montar({
      originCep: "38500-000",
      storeAddress: ENDERECO_DE_CEP_UNICO,
      storeCity: "Monte Carmelo",
      storeState: "MG",
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    await focarESairDoCep();

    expect(campo("endereco-rua").value).toBe("Rua das Flores");
    expect(campo("endereco-bairro").value).toBe("Centro");
    expect(campo("endereco-cidade").value).toBe("Monte Carmelo");
    expect(campo("endereco-uf").value).toBe("MG");
    expect(ultima()?.alterado).toBe(false);
    expect(ultima()?.motivo).toBeNull();
  });

  it("focar e sair do CEP sem mudar nada NÃO sobrescreve o que a lojista digitou", async () => {
    await montar({
      originCep: "01310-100",
      storeAddress:
        "Avenida Paulista, 1578 — Bela Vista, São Paulo/SP — CEP 01310-100",
      storeCity: "São Paulo",
      storeState: "SP",
    });
    await digitar("endereco-rua", "Minha rua corrigida");
    await focarESairDoCep();

    expect(campo("endereco-rua").value).toBe("Minha rua corrigida");
    expect(campo("endereco-bairro").value).toBe("Bela Vista");
  });

  it("loja antiga (CEP salvo, rua vazia): focar e sair do CEP preenche SÓ o que está vazio", async () => {
    await montar({
      originCep: "01310-100",
      storeAddress: "Av. Paulista 1578, perto do metrô",
      storeCity: "São Paulo",
      storeState: "SP",
    });
    await digitar("endereco-bairro", "Meu bairro");
    await focarESairDoCep();

    expect(campo("endereco-rua").value).toBe("Avenida Paulista");
    expect(campo("endereco-bairro").value).toBe("Meu bairro");
    expect(campo("endereco-cidade").value).toBe("São Paulo");
  });

  it("CEP que mudou de verdade refaz rua, bairro, cidade e UF", async () => {
    await montar({
      originCep: "01310-100",
      storeAddress:
        "Avenida Paulista, 1578 — Bela Vista, São Paulo/SP — CEP 01310-100",
      storeCity: "São Paulo",
      storeState: "SP",
    });
    await digitarOCep("13010000");

    expect(campo("endereco-rua").value).toBe("Rua Barão de Jaguara");
    expect(campo("endereco-bairro").value).toBe("Centro");
    expect(campo("endereco-cidade").value).toBe("Campinas");
  });

  // ── Busca do CEP em andamento ─────────────────────────────────────────
  // Trocou o CEP e clicou em Salvar ANTES de a busca responder: na tela só o
  // CEP já era o novo e rua/bairro/cidade ainda eram os do CEP de antes —
  // `onMudou` entregava esse meio-a-meio como pronto para gravar.
  const SALVO_PAULISTA = {
    originCep: "01310-100",
    storeAddress:
      "Avenida Paulista, 1578 — Bela Vista, São Paulo/SP — CEP 01310-100",
    storeCity: "São Paulo",
    storeState: "SP",
  };

  // A resposta do CEP só sai quando o teste manda (`liberar`).
  function instalarProvedorQueEspera() {
    const esperando: Array<() => void> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (url: string) =>
          new Promise<Response>((resolve) => {
            esperando.push(() => {
              const cep = /(\d{8})/.exec(url)?.[1] ?? "";
              resolve(
                new Response(JSON.stringify(ENDERECOS_POR_CEP.get(cep) ?? {}), {
                  status: 200,
                }),
              );
            });
          }),
      ),
    );
    return async () => {
      await act(async () => {
        for (const sai of esperando.splice(0)) sai();
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    };
  }

  it("CEP trocado e busca ainda no ar: NÃO entrega CEP novo com o endereço antigo", async () => {
    const liberar = instalarProvedorQueEspera();
    await montar(SALVO_PAULISTA);
    await liberar(); // a conferência do CEP salvo, ao abrir a tela
    await digitar("endereco-cep", "13010000");

    // rua/bairro/cidade ainda são os de São Paulo: não pode gravar assim
    expect(campo("endereco-rua").value).toBe("Avenida Paulista");
    expect(ultima()?.alterado).toBe(true);
    expect(ultima()?.valores).toBeNull();
    expect(ultima()?.motivo).toMatch(/busca do CEP/i);
    expect(hospedeiro.textContent).toContain("busca do CEP");

    // a busca respondeu: o endereço é o do CEP novo e o Salvar libera
    await liberar();
    expect(campo("endereco-rua").value).toBe("Rua Barão de Jaguara");
    expect(ultima()?.motivo).toBeNull();
    expect(ultima()?.valores).toEqual({
      originCep: "13010-000",
      storeAddress:
        "Rua Barão de Jaguara, 1578 — Centro, Campinas/SP — CEP 13010-000",
      storeCity: "Campinas",
      storeState: "SP",
    });
  });

  it("conferir o CEP salvo ao abrir a tela (busca no ar) NÃO trava o que já está salvo", async () => {
    instalarProvedorQueEspera();
    await montar(SALVO_PAULISTA);
    await digitar("endereco-numero", "1600");

    expect(ultima()?.motivo).toBeNull();
    expect(ultima()?.valores?.storeAddress).toContain("1600");
  });

  // ── CEP que NÃO existe ────────────────────────────────────────────────
  // Defeito medido: trocar o CEP por um que nenhum provedor conhece deixava
  // rua/número/cidade/UF do CEP ANTIGO na tela, o motivo ficava vazio e o
  // Salvar gravava "99999-999" com o endereço de São Paulo. Agora o CEP que
  // não existe SÓ libera se a lojista mexer no endereço (aí ela afirma que o
  // endereço é daquele CEP, que pode ser novo demais para os provedores).
  it("CEP que não existe, com o endereço de antes intacto: NÃO entrega CEP novo com endereço antigo", async () => {
    await montar(SALVO_PAULISTA);
    await digitarOCep("99999999");

    expect(hospedeiro.textContent).toContain("CEP não encontrado");
    // o que estava escrito foi mantido na tela...
    expect(campo("endereco-rua").value).toBe("Avenida Paulista");
    // ...mas não vale gravar: é o endereço de OUTRO CEP
    expect(ultima()?.alterado).toBe(true);
    expect(ultima()?.valores).toBeNull();
    expect(ultima()?.motivo).toMatch(/esse CEP não foi encontrado/i);
    expect(hospedeiro.textContent).toContain(
      "Para salvar o endereço: esse CEP não foi encontrado",
    );
  });

  it("CEP que não existe: ela corrige a rua à mão e aí o endereço dela pode ser salvo", async () => {
    await montar(SALVO_PAULISTA);
    await digitarOCep("99999999");
    expect(ultima()?.valores).toBeNull();

    await digitar("endereco-rua", "Rua Nova do Bairro Novo");
    expect(ultima()?.motivo).toBeNull();
    expect(ultima()?.valores).toEqual({
      originCep: "99999-999",
      storeAddress:
        "Rua Nova do Bairro Novo, 1578 — Bela Vista, São Paulo/SP — CEP 99999-999",
      storeCity: "São Paulo",
      storeState: "SP",
    });
    expect(hospedeiro.textContent).not.toContain("esse CEP não foi encontrado");
  });

  it("CEP que não existe: trocar só o número (rua longa com dois CEPs) também libera", async () => {
    await montar(SALVO_PAULISTA);
    await digitarOCep("99999999");
    expect(ultima()?.valores).toBeNull();

    await digitar("endereco-numero", "2900");
    expect(ultima()?.motivo).toBeNull();
    expect(ultima()?.valores?.originCep).toBe("99999-999");
  });

  it("CEP que não existe: sair e voltar ao campo do CEP não destrava, e a edição dela não é desfeita", async () => {
    await montar(SALVO_PAULISTA);
    await digitarOCep("99999999");
    // reconsultar o MESMO CEP (blur) responde "não existe" de novo
    await digitarOCep("99999999");
    expect(ultima()?.valores).toBeNull();

    await digitar("endereco-rua", "Rua Nova do Bairro Novo");
    expect(ultima()?.valores?.originCep).toBe("99999-999");
    await digitarOCep("99999999");
    // ela já tinha confirmado o endereço: sair do campo não a trava de novo
    expect(ultima()?.motivo).toBeNull();
    expect(ultima()?.valores?.storeAddress).toContain(
      "Rua Nova do Bairro Novo",
    );
  });

  it("CEP que não existe e depois corrigido para um que existe: o endereço do CEP certo libera o salvar", async () => {
    await montar(SALVO_PAULISTA);
    await digitarOCep("99999999");
    expect(ultima()?.valores).toBeNull();

    await digitarOCep("13010000");
    expect(campo("endereco-rua").value).toBe("Rua Barão de Jaguara");
    expect(ultima()?.motivo).toBeNull();
    expect(ultima()?.valores?.originCep).toBe("13010-000");
  });

  it("voltar ao CEP salvo (que os provedores não conhecem) com o endereço de OUTRO CEP na tela: não grava a mistura", async () => {
    await montar({
      originCep: "99999-999",
      storeAddress:
        "Rua Nova do Bairro Novo, 10 — Bairro Novo, Campinas/SP — CEP 99999-999",
      storeCity: "Campinas",
      storeState: "SP",
    });
    await digitarOCep("01310100"); // existe: o endereço vira o da Paulista
    expect(campo("endereco-rua").value).toBe("Avenida Paulista");
    await digitarOCep("99999999"); // volta ao CEP salvo, que ninguém conhece

    expect(campo("endereco-rua").value).toBe("Avenida Paulista");
    expect(ultima()?.alterado).toBe(true);
    expect(ultima()?.valores).toBeNull();
    expect(ultima()?.motivo).toMatch(/esse CEP não foi encontrado/i);
  });

  it("o CEP salvo que os provedores não conhecem, sem mexer em nada, não acusa nem altera nada", async () => {
    await montar({
      originCep: "99999-999",
      storeAddress:
        "Rua Nova do Bairro Novo, 10 — Bairro Novo, Campinas/SP — CEP 99999-999",
      storeCity: "Campinas",
      storeState: "SP",
    });
    await digitarOCep("99999999");

    expect(ultima()?.alterado).toBe(false);
    expect(ultima()?.motivo).toBeNull();
    expect(hospedeiro.textContent).not.toContain("Para salvar o endereço");
  });

  it("errou um CEP e voltou ao CEP salvo (que ninguém conhece): tudo igual ao salvo, sem aviso de 'para salvar'", async () => {
    await montar({
      originCep: "99999-999",
      storeAddress:
        "Rua Nova do Bairro Novo, 10 — Bairro Novo, Campinas/SP — CEP 99999-999",
      storeCity: "Campinas",
      storeState: "SP",
    });
    await digitarOCep("88888888"); // não existe: trava, endereço é o de antes
    expect(ultima()?.valores).toBeNull();
    await digitarOCep("99999999"); // voltou ao salvo: nada a gravar

    expect(ultima()?.alterado).toBe(false);
    expect(ultima()?.motivo).toBeNull();
    expect(hospedeiro.textContent).not.toContain("Para salvar o endereço");
  });

  // ── CEP trocado e a busca NÃO respondeu (rede fora, demora) ─────────────
  // Defeito medido: trocar só o CEP (São Paulo -> Campinas) com a busca
  // falhando deixava o Salvar livre e a loja gravava o CEP novo com a rua e a
  // cidade de antes (endereço misturado na vitrine). Falha de rede não prova
  // que o CEP não existe (por isso a mensagem é outra), mas também não prova
  // que o endereço de antes serve: sem busca ok e sem a lojista confirmar
  // mexendo no endereço, não grava.
  function instalarRedeFora() {
    const erro = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchFora = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    vi.stubGlobal("fetch", fetchFora);
    return { erro, fetchFora };
  }

  const MOTIVO_DA_REDE = /não conseguimos buscar o CEP novo/i;

  it("falha de REDE na busca: CEP novo com o endereço de antes NÃO pode ser salvo, e a tela diz como seguir", async () => {
    const { erro } = instalarRedeFora();
    await montar(SALVO_PAULISTA);
    await digitarOCep("13010000");

    expect(hospedeiro.textContent).toContain("Não foi possível buscar o CEP");
    expect(hospedeiro.textContent).not.toContain("esse CEP não foi encontrado");
    expect(campo("endereco-rua").value).toBe("Avenida Paulista");
    expect(ultima()?.alterado).toBe(true);
    expect(ultima()?.valores).toBeNull();
    expect(ultima()?.motivo).toMatch(MOTIVO_DA_REDE);
    expect(ultima()?.motivo).toMatch(/Tente de novo ou preencha rua e cidade/);
    expect(hospedeiro.textContent).toContain(
      "Para salvar o endereço: não conseguimos buscar o CEP novo",
    );
    erro.mockRestore();
  });

  it("falha de REDE: preencher a rua à mão libera o Salvar com o endereço dela", async () => {
    const { erro } = instalarRedeFora();
    await montar(SALVO_PAULISTA);
    await digitarOCep("13010000");
    expect(ultima()?.valores).toBeNull();

    await digitar("endereco-rua", "Rua Barão de Jaguara");
    await digitar("endereco-bairro", "Centro");
    await digitar("endereco-cidade", "Campinas");
    expect(ultima()?.motivo).toBeNull();
    expect(ultima()?.valores?.originCep).toBe("13010-000");
    expect(ultima()?.valores?.storeCity).toBe("Campinas");
    expect(hospedeiro.textContent).not.toContain("Para salvar o endereço");
    erro.mockRestore();
  });

  it("falha de REDE: 'Tentar de novo' refaz a busca e, achando, o endereço do CEP novo libera o Salvar", async () => {
    const { erro } = instalarRedeFora();
    await montar(SALVO_PAULISTA);
    await digitarOCep("13010000");
    expect(ultima()?.valores).toBeNull();

    instalarProvedorDeCep(); // a rede voltou
    const tentar = [...hospedeiro.querySelectorAll("button")].find((b) =>
      (b.textContent ?? "").includes("Tentar de novo"),
    );
    expect(tentar).toBeDefined();
    await act(async () => {
      tentar?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 30));
    });

    expect(campo("endereco-rua").value).toBe("Rua Barão de Jaguara");
    expect(ultima()?.motivo).toBeNull();
    expect(ultima()?.valores?.originCep).toBe("13010-000");
    expect(hospedeiro.textContent).not.toContain("Tentar de novo");
    erro.mockRestore();
  });

  it("busca que DEMORA (estoura o prazo) também bloqueia o CEP novo com o endereço de antes", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      pararABuscaDeCep(); // nenhum provedor responde
      await montar(SALVO_PAULISTA);
      const cep = campo("endereco-cep");
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set;
      await act(async () => {
        cep.focus();
        setter?.call(cep, "13010000");
        cep.dispatchEvent(new Event("input", { bubbles: true }));
        cep.blur(); // entrega o valor na hora
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(TIMEOUT_BUSCA_CEP_MS + 500);
      });

      expect(hospedeiro.textContent).toContain("Não foi possível buscar");
      expect(ultima()?.valores).toBeNull();
      expect(ultima()?.motivo).toMatch(MOTIVO_DA_REDE);
    } finally {
      vi.useRealTimers();
    }
  });

  it("CEP inalterado e a conferência dele falha: o endereço salvo segue podendo ser editado e salvo como antes", async () => {
    const { erro } = instalarRedeFora();
    await montar(SALVO_PAULISTA);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(ultima()?.alterado).toBe(false);
    expect(ultima()?.motivo).toBeNull();

    await digitar("endereco-numero", "1600");
    expect(ultima()?.alterado).toBe(true);
    expect(ultima()?.motivo).toBeNull();
    expect(ultima()?.valores?.storeAddress).toContain("1600");
    expect(hospedeiro.textContent).not.toContain("Para salvar o endereço");
    erro.mockRestore();
  });

  it("número com vírgula: gravado normalizado e, salvo, a tela não fica 'alterada'", async () => {
    await montar();
    await digitarOCep("01310100");
    await digitar("endereco-numero", "1578, fundos");

    const gravado = ultima()?.valores;
    expect(gravado?.storeAddress).toBe(
      "Avenida Paulista, 1578 fundos — Bela Vista, São Paulo/SP — CEP 01310-100",
    );
    expect(ultima()?.alterado).toBe(true);

    // o banco devolve o que foi gravado: nada mais a salvar
    const { EnderecoDaLoja } = await import(
      "@/components/admin/minha-loja/EnderecoDaLoja"
    );
    await act(async () => {
      raiz.render(
        <EnderecoDaLoja
          originCep={gravado?.originCep}
          storeAddress={gravado?.storeAddress}
          storeCity={gravado?.storeCity}
          storeState={gravado?.storeState}
          onMudou={onMudou}
        />,
      );
    });
    expect(ultima()?.alterado).toBe(false);
  });

  it("limites de tamanho: a cidade aceita até 160 (o máximo da identidade)", async () => {
    await montar();
    expect(campo("endereco-cidade").maxLength).toBe(160);
    expect(campo("endereco-rua").maxLength).toBeGreaterThan(0);
    expect(campo("endereco-numero").maxLength).toBeGreaterThan(0);
    expect(campo("endereco-bairro").maxLength).toBeGreaterThan(0);
    expect(campo("endereco-complemento").maxLength).toBeGreaterThan(0);
  });

  it("o campo de CEP e os de endereço têm alvo de toque de 44px (h-11)", async () => {
    await montar();
    for (const id of [
      "endereco-cep",
      "endereco-rua",
      "endereco-numero",
      "endereco-complemento",
      "endereco-bairro",
      "endereco-cidade",
      "endereco-uf",
    ]) {
      expect(campo(id).className).toContain("h-11");
    }
  });
});
