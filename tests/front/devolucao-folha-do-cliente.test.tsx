// @vitest-environment jsdom
//
// Folha de pedido de devolução/troca do CLIENTE (SolicitarDevolucaoSheet):
// quatro passos — itens, motivo (+ fotos), resolução e forma de devolver,
// revisão com a nota legal — e o protocolo na hora (Decreto 7.962/2013).
// Prova o caminho feliz com o PAYLOAD exato da RPC, a validação de cada
// passo (inclusive a foto obrigatória para problema no produto) e que a
// recusa do servidor aparece como veio.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DadosDaSolicitacao } from "@/hooks/useDevolucaoCliente";
import type { ElegibilidadeDevolucao } from "@/types/devolucao";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  }),
}));

// O jsdom não decodifica imagem (o <img> nunca carrega nem falha): a conferência
// "a foto abre?" é dublada aqui. A de verdade tem teste próprio.
vi.mock("@/lib/imagem-abre", () => ({ imagemAbre: async () => true }));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const ELEGIBILIDADE: ElegibilidadeDevolucao = {
  pode: true,
  motivo_bloqueio: null,
  entregue_em: "2026-09-24T15:00:00Z",
  dias_desde_entrega: 2,
  modalidade: "nacional",
  metodos: ["etiqueta_reversa", "envio_proprio"],
  prazos: {
    arrependimento_ate: "2026-10-01",
    troca_ate: "2026-10-24",
    vicio_ate: "2026-12-23",
  },
  janelas: { arrependimento: true, troca: true, vicio: true },
  itens: [
    {
      order_item_id: "oi-1",
      product_id: "p-1",
      product_name: "Tênis",
      image_url: null,
      quantidade: 2,
      ja_devolvida: 0,
      disponivel: 2,
      valor_unitario: 100,
    },
  ],
  politica: {
    prazo_arrependimento_dias: 7,
    prazo_troca_dias: 30,
    prazo_vicio_dias: 90,
    aceita_troca: true,
    aceita_vale: true,
    exige_fotos_vicio: true,
    metodos_locais: ["entrega_na_loja", "coleta"],
    metodos_nacionais: ["etiqueta_reversa", "envio_proprio"],
    reembolso_momento: "ao_receber",
    frete_troca_pago_por: "cliente",
    categorias_sem_troca: [],
    texto_politica: "Trocas em até 30 dias, com etiqueta.",
    endereco_devolucao: null,
    updated_at: null,
  },
};

const solicitar = vi.fn();
const enviarFoto = vi.fn();
const onAbertoMudou = vi.fn();

let raiz: Root;
let hospedeiro: HTMLDivElement;

beforeEach(() => {
  solicitar.mockReset();
  enviarFoto.mockReset();
  onAbertoMudou.mockReset();
  solicitar.mockResolvedValue({
    ok: true,
    valor: {
      id: "d-1",
      protocolo: "DV260926-ABCDE",
      tipo: "arrependimento",
      status: "solicitada",
    },
  });
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(async () => {
  act(() => raiz.unmount());
  // O FocusScope do Radix devolve o foco num setTimeout(0) ao desmontar. Sem
  // esperar, o do último teste dispara depois que o jsdom do arquivo saiu e o
  // `dispatchEvent` recusa o evento ("parameter 1 is not of type 'Event'").
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  hospedeiro.remove();
  document.body.innerHTML = "";
});

async function montar(
  elegibilidade = ELEGIBILIDADE,
  enderecoDaLoja: string | null = "Rua A, 10",
  rotulosDosItens?: Readonly<Record<string, string>>,
) {
  const { SolicitarDevolucaoSheet } = await import(
    "@/components/devolucao/SolicitarDevolucaoSheet"
  );
  await act(async () => {
    raiz.render(
      <SolicitarDevolucaoSheet
        aberto
        onAbertoMudou={onAbertoMudou}
        elegibilidade={elegibilidade}
        userId="u-1"
        enderecoDaLoja={enderecoDaLoja}
        horarioDaLoja="Seg a Sex, 9h às 18h"
        rotulosDosItens={rotulosDosItens}
        solicitar={solicitar}
        enviarFoto={enviarFoto}
      />,
    );
  });
}

// A folha é portalada no body: busca no DOCUMENTO.
const folha = () =>
  document.querySelector<HTMLElement>('[data-testid="folha-devolucao"]');

function botao(texto: string): HTMLButtonElement | undefined {
  return Array.from(folha()?.querySelectorAll("button") ?? []).find(
    (b) =>
      b.textContent?.trim() === texto || b.getAttribute("aria-label") === texto,
  );
}

async function clicar(el: HTMLElement | null | undefined) {
  expect(el).toBeTruthy();
  await act(async () => {
    el?.click();
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });
}

const radio = (valor: string) =>
  folha()?.querySelector<HTMLInputElement>(
    `input[type="radio"][value="${valor}"]`,
  );

const alerta = () =>
  folha()?.querySelector('[role="alert"]')?.textContent ?? "";

async function escolherFoto(nome = "foto.jpg") {
  const entrada = folha()?.querySelector<HTMLInputElement>(
    '[data-testid="entrada-fotos-devolucao"]',
  );
  expect(entrada).toBeTruthy();
  const arquivo = new File(["x"], nome, { type: "image/jpeg" });
  Object.defineProperty(entrada, "files", {
    configurable: true,
    value: [arquivo],
  });
  await act(async () => {
    entrada?.dispatchEvent(new Event("change", { bubbles: true }));
  });
  return arquivo;
}

describe("SolicitarDevolucaoSheet — pedido de devolução do cliente", () => {
  it("substitui a miniatura com erro sem perder nome, variação e quantidade", async () => {
    await montar(
      {
        ...ELEGIBILIDADE,
        itens: ELEGIBILIDADE.itens.map((item) => ({
          ...item,
          image_url: "/foto-do-tenis-quebrada.jpg",
        })),
      },
      undefined,
      { "oi-1": "Cor Azul · Tamanho 38" },
    );
    const itens = folha()?.querySelector('[data-testid="passo-itens"]');
    const foto = itens?.querySelector('img[src="/foto-do-tenis-quebrada.jpg"]');
    expect(foto).toBeTruthy();
    act(() => foto?.dispatchEvent(new Event("error")));
    expect(
      itens?.querySelector('[aria-label="Foto indisponível"]'),
    ).toBeTruthy();
    expect(itens?.contains(foto ?? null)).toBe(false);
    expect(itens?.textContent).toContain("Tênis");
    expect(itens?.textContent).toContain("Cor Azul · Tamanho 38");
    expect(itens?.textContent).toContain("pode devolver 2");
  });

  // "Eu mesmo envio": a cliente escolhe o método SEM saber para onde mandar o
  // pacote. O bloco de endereço (que só "Entregar na loja" tinha) aparece
  // também aqui.
  async function ateOPassoDoMetodo(elegibilidade = ELEGIBILIDADE) {
    await montar(elegibilidade);
    await clicar(botao("Aumentar Tênis"));
    await clicar(botao("Continuar"));
    await clicar(radio("tamanho_pequeno"));
    await clicar(botao("Continuar"));
  }

  it("não oferece leitura de política vazia mesmo quando o banco traz Enter e espaços", async () => {
    await ateOPassoDoMetodo({
      ...ELEGIBILIDADE,
      politica: { ...ELEGIBILIDADE.politica, texto_politica: " \n\t\n " },
    });
    await clicar(radio("reembolso"));
    await clicar(radio("envio_proprio"));
    await clicar(botao("Continuar"));
    expect(
      folha()?.querySelector('[data-testid="passo-revisao"]'),
    ).not.toBeNull();
    expect(folha()?.textContent).not.toContain(
      "Ler a política de trocas da loja",
    );
  });

  it("o sucesso mantém Fechar dentro de um corpo com rolagem interna", async () => {
    await ateOPassoDoMetodo();
    await clicar(radio("reembolso"));
    await clicar(radio("envio_proprio"));
    await clicar(botao("Continuar"));
    await clicar(botao("Confirmar devolução"));
    const sucesso = document.querySelector('[data-testid="devolucao-sucesso"]');
    expect(sucesso?.classList.contains("overflow-y-auto")).toBe(true);
    expect(sucesso?.classList.contains("min-h-0")).toBe(true);
    expect(sucesso?.classList.contains("flex-1")).toBe(true);
    expect(sucesso?.querySelector("button:last-child")?.textContent).toBe(
      "Fechar",
    );
  });

  it("envio próprio: o passo do método mostra para onde mandar o pacote", async () => {
    await ateOPassoDoMetodo();
    expect(folha()?.textContent).toContain("Envie para: Rua A, 10");
  });

  it("envio próprio sem endereço da loja: manda pedir o endereço à loja", async () => {
    await montar(ELEGIBILIDADE, null);
    await clicar(botao("Aumentar Tênis"));
    await clicar(botao("Continuar"));
    await clicar(radio("tamanho_pequeno"));
    await clicar(botao("Continuar"));
    expect(folha()?.textContent).not.toContain("Envie para:");
    expect(folha()?.textContent).toContain("Peça o endereço de envio à loja");
  });

  it("devolução parcial mostra somente o valor selecionado", async () => {
    await ateOPassoDoMetodo();
    await clicar(radio("reembolso"));
    await clicar(radio("envio_proprio"));
    await clicar(botao("Continuar"));

    const revisao = folha()?.querySelector('[data-testid="passo-revisao"]');
    const linhaDoItem = [...(revisao?.querySelectorAll("span") ?? [])].find(
      (el) => el.textContent === "1× Tênis",
    )?.parentElement;
    expect(linhaDoItem).toBeTruthy();
    expect(
      linhaDoItem?.lastElementChild?.textContent?.replace(/\s/g, " "),
    ).toBe("R$ 100,00");
    const linhaDoValor = [...(revisao?.querySelectorAll("span") ?? [])].find(
      (el) => el.textContent === "Valor dos itens",
    )?.parentElement;
    expect(linhaDoValor).toBeTruthy();
    expect(
      linhaDoValor?.lastElementChild?.textContent?.replace(/\s/g, " "),
    ).toBe("R$ 100,00");
    expect(revisao?.textContent?.replace(/\s/g, " ")).not.toContain(
      "R$ 200,00",
    );
  });

  it("devolver 2 de 3 unidades a R$ 19,99 mostra R$ 39,98, não o preço unitário nem o pedido inteiro", async () => {
    await montar({
      ...ELEGIBILIDADE,
      itens: [
        {
          ...ELEGIBILIDADE.itens[0],
          quantidade: 3,
          disponivel: 3,
          valor_unitario: 19.99,
        },
      ],
    });
    await clicar(botao("Aumentar Tênis"));
    await clicar(botao("Aumentar Tênis"));
    await clicar(botao("Continuar"));
    await clicar(radio("tamanho_pequeno"));
    await clicar(botao("Continuar"));
    await clicar(radio("reembolso"));
    await clicar(radio("envio_proprio"));
    await clicar(botao("Continuar"));

    const revisao = folha()?.querySelector('[data-testid="passo-revisao"]');
    const linhaDoItem = [...(revisao?.querySelectorAll("span") ?? [])].find(
      (el) => el.textContent === "2× Tênis",
    )?.parentElement;
    expect(linhaDoItem).toBeTruthy();
    expect(
      linhaDoItem?.lastElementChild?.textContent?.replace(/\s/g, " "),
    ).toBe("R$ 39,98");
    const linhaDoValor = [...(revisao?.querySelectorAll("span") ?? [])].find(
      (el) => el.textContent === "Valor dos itens",
    )?.parentElement;
    expect(linhaDoValor).toBeTruthy();
    expect(
      linhaDoValor?.lastElementChild?.textContent?.replace(/\s/g, " "),
    ).toBe("R$ 39,98");
    expect(revisao?.textContent?.replace(/\s/g, " ")).not.toContain("R$ 59,97");

    await clicar(botao("Confirmar devolução"));
    expect(solicitar).toHaveBeenCalledWith(
      expect.objectContaining({
        itens: [{ order_item_id: "oi-1", quantidade: 2 }],
        resolucao: "reembolso",
      }),
    );
  });

  it("caminho feliz: item, motivo, resolução e método viram o payload da RPC e o protocolo aparece", async () => {
    await montar();
    expect(folha()?.textContent).toContain("O que vai voltar?");
    // Prazos da elegibilidade à vista no primeiro passo.
    expect(folha()?.textContent).toContain("até 01/10/2026");
    expect(folha()?.textContent).toContain("até 23/12/2026");

    // Passo 1 sem item: não avança, e diz por quê.
    await clicar(botao("Continuar"));
    expect(alerta()).toContain("Escolha ao menos um item para devolver.");

    await clicar(botao("Aumentar Tênis"));
    await clicar(botao("Continuar"));

    // Passo 2
    expect(
      folha()?.querySelector('[data-testid="passo-motivo"]'),
    ).not.toBeNull();
    await clicar(radio("tamanho_pequeno"));
    await clicar(botao("Continuar"));

    // Passo 3: reembolso existe (arrependimento aberto); método nacional.
    expect(radio("reembolso")).toBeTruthy();
    await clicar(radio("reembolso"));
    await clicar(radio("envio_proprio"));
    await clicar(botao("Continuar"));

    // Passo 4: revisão + nota legal (art. 49) + frete só com pedido inteiro.
    const revisao = folha()?.querySelector('[data-testid="passo-revisao"]');
    expect(revisao?.textContent).toContain("1× Tênis");
    expect(revisao?.textContent).toContain("art. 49");
    expect(revisao?.textContent).toContain(
      "O frete de ida só é devolvido quando o pedido inteiro é reembolsado; peça trocada ou que virou vale-troca não entra nessa conta.",
    );

    await clicar(botao("Confirmar devolução"));

    expect(enviarFoto).not.toHaveBeenCalled();
    expect(solicitar).toHaveBeenCalledTimes(1);
    const dados = solicitar.mock.calls[0][0] as DadosDaSolicitacao;
    expect(dados).toEqual({
      itens: [{ order_item_id: "oi-1", quantidade: 1 }],
      motivo: "tamanho_pequeno",
      detalhe: "",
      resolucao: "reembolso",
      metodo: "envio_proprio",
      fotos: [],
    });

    const sucesso = document.querySelector('[data-testid="devolucao-sucesso"]');
    expect(sucesso?.textContent).toContain("DV260926-ABCDE");
    expect(sucesso?.textContent).toContain("Pedido de devolução enviado");
  });

  it("problema no produto exige foto: sem ela o passo 2 não avança; com ela, a foto sobe antes da RPC", async () => {
    enviarFoto.mockResolvedValue({ ok: true, valor: "u-1/oi/abc.jpg" });
    solicitar.mockResolvedValue({
      ok: true,
      valor: {
        id: "d-2",
        protocolo: "DV2",
        tipo: "vicio",
        status: "solicitada",
      },
    });
    await montar();

    await clicar(botao("Aumentar Tênis"));
    await clicar(botao("Aumentar Tênis"));
    await clicar(botao("Continuar"));

    await clicar(radio("defeito"));
    expect(folha()?.textContent).toContain(
      "obrigatório para problema no produto",
    );
    await clicar(botao("Continuar"));
    expect(alerta()).toBe("Envie ao menos uma foto do problema no produto.");
    expect(
      folha()?.querySelector('[data-testid="passo-motivo"]'),
    ).not.toBeNull();

    const arquivo = await escolherFoto();
    await clicar(botao("Continuar"));
    expect(
      folha()?.querySelector('[data-testid="passo-resolucao"]'),
    ).not.toBeNull();

    await clicar(radio("troca"));
    await clicar(radio("etiqueta_reversa"));
    await clicar(botao("Continuar"));

    const revisao = folha()?.querySelector('[data-testid="passo-revisao"]');
    expect(revisao?.textContent).toContain("arts. 18 e 26");
    // As 2 unidades = pedido inteiro, mas a solução é TROCA: não há dinheiro,
    // então o frete NÃO volta (ver devolucao-frete-so-volta-no-reembolso).
    expect(revisao?.textContent).not.toContain(
      "o frete que você pagou também é devolvido",
    );

    await clicar(botao("Confirmar devolução"));

    expect(enviarFoto).toHaveBeenCalledWith(arquivo, "u-1");
    expect(solicitar).toHaveBeenCalledWith(
      expect.objectContaining({
        itens: [{ order_item_id: "oi-1", quantidade: 2 }],
        motivo: "defeito",
        resolucao: "troca",
        metodo: "etiqueta_reversa",
        fotos: ["u-1/oi/abc.jpg"],
      }),
    );
    expect(enviarFoto.mock.invocationCallOrder[0]).toBeLessThan(
      solicitar.mock.invocationCallOrder[0],
    );
  });

  // O banco (solicitar_devolucao) só confere as categorias "sem troca" na TROCA
  // de política (fora da desistência, sem defeito) e recusa o envio inteiro. A
  // folha avisa no passo do motivo, antes de a cliente preencher o resto; na
  // desistência e no defeito a categoria não conta e não há aviso.
  const COM_CATEGORIAS_SEM_TROCA = {
    ...ELEGIBILIDADE,
    politica: {
      ...ELEGIBILIDADE.politica,
      categorias_sem_troca: ["Calcinhas", " Brincos "],
    },
  };
  const avisoSemTroca = () =>
    folha()?.querySelector('[data-testid="aviso-categorias-sem-troca"]')
      ?.textContent ?? null;

  it("troca de política com categorias sem troca: avisa no passo do motivo que o pedido pode ser recusado", async () => {
    await montar({
      ...COM_CATEGORIAS_SEM_TROCA,
      janelas: { arrependimento: false, troca: true, vicio: true },
    });
    await clicar(botao("Aumentar Tênis"));
    await clicar(botao("Continuar"));
    expect(avisoSemTroca()).toBeNull();
    await clicar(radio("nao_gostei"));
    expect(avisoSemTroca()).toBe(
      "A loja não troca por tamanho ou gosto produtos das categorias Calcinhas e Brincos. Se algum item escolhido for de uma delas, o pedido pode ser recusado.",
    );
    // Motivo de problema: a categoria não conta, o aviso some.
    await clicar(radio("defeito"));
    expect(avisoSemTroca()).toBeNull();
  });

  it("dentro da desistência a categoria sem troca não conta: nenhum aviso de recusa", async () => {
    await montar(COM_CATEGORIAS_SEM_TROCA);
    await clicar(botao("Aumentar Tênis"));
    await clicar(botao("Continuar"));
    await clicar(radio("nao_gostei"));
    expect(avisoSemTroca()).toBeNull();
    await clicar(botao("Continuar"));
    expect(radio("troca")).toBeTruthy();
    expect(folha()?.textContent).not.toContain("Se algum item escolhido for");
  });

  it("fora do arrependimento, 'mudei de ideia' só oferece troca ou vale", async () => {
    await montar({
      ...ELEGIBILIDADE,
      janelas: { arrependimento: false, troca: true, vicio: true },
    });
    await clicar(botao("Aumentar Tênis"));
    await clicar(botao("Continuar"));
    await clicar(radio("nao_gostei"));
    await clicar(botao("Continuar"));

    expect(radio("reembolso")).toBeFalsy();
    expect(radio("troca")).toBeTruthy();
    expect(radio("vale")).toBeTruthy();
    const texto = folha()?.textContent ?? "";
    expect(texto).toContain(
      "O prazo de arrependimento terminou. Você pode solicitar uma troca. Se a loja oferecer vale-troca, essa opção aparece abaixo.",
    );
    expect(texto).not.toContain("virar vale-troca");
  });

  it("compra de balcão com troca: o quadro da resolução não fala de um arrependimento que essa compra nunca teve", async () => {
    await montar({
      ...ELEGIBILIDADE,
      prazos: { ...ELEGIBILIDADE.prazos, arrependimento_ate: null },
      janelas: { arrependimento: false, troca: true, vicio: true },
    });
    await clicar(botao("Aumentar Tênis"));
    await clicar(botao("Continuar"));
    await clicar(radio("nao_gostei"));
    await clicar(botao("Continuar"));

    // Chegou ao passo 3 e a troca continua oferecida.
    expect(
      folha()?.querySelector('[data-testid="passo-resolucao"]'),
    ).toBeTruthy();
    expect(radio("troca")).toBeTruthy();
    expect(radio("vale")).toBeTruthy();
    const texto = folha()?.textContent ?? "";
    expect(texto).not.toContain("prazo de arrependimento");
    expect(texto).toContain(
      "Você pode solicitar uma troca. Se a loja oferecer vale-troca, essa opção aparece abaixo.",
    );
    expect(texto).not.toContain("virar vale-troca");
  });

  it("online com troca desligada e arrependimento vencido: o motivo bloqueado fala em desistir, não que a loja não troca", async () => {
    await montar({
      ...ELEGIBILIDADE,
      prazos: { ...ELEGIBILIDADE.prazos, troca_ate: null },
      janelas: { arrependimento: false, troca: false, vicio: true },
    });
    await clicar(botao("Aumentar Tênis"));
    await clicar(botao("Continuar"));

    const texto = folha()?.textContent ?? "";
    expect(texto).toContain("O prazo para desistir da compra terminou.");
    expect(texto).not.toContain("A loja não faz troca por tamanho ou gosto.");
    expect(texto).not.toContain(
      "O prazo para troca ou arrependimento terminou.",
    );
  });

  it("compra de balcão sem troca: o motivo bloqueado diz que a loja não faz troca por gosto", async () => {
    await montar({
      ...ELEGIBILIDADE,
      prazos: {
        ...ELEGIBILIDADE.prazos,
        arrependimento_ate: null,
        troca_ate: null,
      },
      janelas: { arrependimento: false, troca: false, vicio: true },
    });
    await clicar(botao("Aumentar Tênis"));
    await clicar(botao("Continuar"));

    const texto = folha()?.textContent ?? "";
    expect(texto).toContain("A loja não faz troca por tamanho ou gosto.");
    expect(texto).not.toContain("O prazo para desistir da compra terminou.");
    expect(texto).not.toContain(
      "O prazo para troca ou arrependimento terminou.",
    );
  });

  it("falha no envio da foto para tudo antes da RPC e mostra o motivo", async () => {
    enviarFoto.mockResolvedValue({
      ok: false,
      erro: "A foto passa de 5 MB. Escolha uma menor.",
    });
    await montar();
    await clicar(botao("Aumentar Tênis"));
    await clicar(botao("Continuar"));
    await clicar(radio("avariado_no_transporte"));
    await escolherFoto();
    await clicar(botao("Continuar"));
    await clicar(radio("reembolso"));
    await clicar(radio("envio_proprio"));
    await clicar(botao("Continuar"));
    await clicar(botao("Confirmar devolução"));

    expect(solicitar).not.toHaveBeenCalled();
    expect(alerta()).toBe("A foto passa de 5 MB. Escolha uma menor.");
  });

  it("recusa do servidor aparece como veio, sem tela de sucesso", async () => {
    solicitar.mockResolvedValue({
      ok: false,
      erro: "Já existe uma devolução em andamento para este pedido.",
    });
    await montar();
    await clicar(botao("Aumentar Tênis"));
    await clicar(botao("Continuar"));
    await clicar(radio("desisti"));
    await clicar(botao("Continuar"));
    await clicar(radio("vale"));
    await clicar(radio("envio_proprio"));
    await clicar(botao("Continuar"));
    await clicar(botao("Confirmar devolução"));

    expect(alerta()).toBe(
      "Já existe uma devolução em andamento para este pedido.",
    );
    expect(
      document.querySelector('[data-testid="devolucao-sucesso"]'),
    ).toBeNull();
  });
});
