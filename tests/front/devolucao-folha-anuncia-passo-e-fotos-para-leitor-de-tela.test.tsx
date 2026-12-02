// @vitest-environment jsdom
//
// Folha de pedido de devolução (SolicitarDevolucaoSheet) para leitor de tela:
//  1. Trocar de passo (Continuar/Voltar) era mudo: o título muda de texto e o
//     foco fica no botão. Agora uma região de status diz "Passo N de 4: título".
//  2. Com várias fotos, todos os botões diziam "Remover foto" e todas as imagens
//     "Foto escolhida". Agora cada uma diz qual é (N de TOTAL); com uma só, o
//     texto continua o mesmo.
//  3. Adicionar foto não avisava nada; agora a região de status diz quantas já
//     estão na lista.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TAMANHO_MAXIMO_DA_FOTO } from "@/lib/devolucao";
import type { ElegibilidadeDevolucao } from "@/types/devolucao";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  }),
}));

const redimensionarImagem = vi.fn(async (arquivo: File) => arquivo);
vi.mock("@/lib/redimensiona-imagem", () => ({
  redimensionarImagem: (arquivo: File) => redimensionarImagem(arquivo),
}));

vi.mock("@/lib/imagem-abre", () => ({ imagemAbre: async () => true }));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const item = (id: string, nome: string, disponivel: number) => ({
  order_item_id: id,
  product_id: `p-${id}`,
  product_name: nome,
  image_url: null,
  quantidade: disponivel,
  ja_devolvida: 0,
  disponivel,
  valor_unitario: 100,
});

const elegibilidade = (
  itens: ElegibilidadeDevolucao["itens"],
): ElegibilidadeDevolucao => ({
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
  itens,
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
    texto_politica: null,
    endereco_devolucao: null,
    updated_at: null,
  },
});

const solicitar = vi.fn();
const enviarFoto = vi.fn();
const descartarFotos = vi.fn();
let raiz: Root;
let hospedeiro: HTMLDivElement;

beforeEach(() => {
  solicitar.mockReset();
  enviarFoto
    .mockReset()
    .mockResolvedValue({ ok: true, valor: "u-1/o-1/a.jpg" });
  descartarFotos.mockReset().mockResolvedValue(undefined);
  redimensionarImagem.mockReset().mockImplementation(async (a) => a);
  vi.mocked(toast.error).mockClear();
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  try {
    act(() => raiz.unmount());
  } catch {
    // já desmontada
  }
  hospedeiro.remove();
  document.body.innerHTML = "";
});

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

async function montar(itens: ElegibilidadeDevolucao["itens"]) {
  const { SolicitarDevolucaoSheet } = await import(
    "@/components/devolucao/SolicitarDevolucaoSheet"
  );
  await act(async () => {
    raiz.render(
      <SolicitarDevolucaoSheet
        aberto
        onAbertoMudou={vi.fn()}
        elegibilidade={elegibilidade(itens)}
        userId="u-1"
        enderecoDaLoja="Rua A, 10"
        horarioDaLoja="Seg a Sex, 9h às 18h"
        solicitar={solicitar}
        enviarFoto={enviarFoto}
        descartarFotos={descartarFotos}
      />,
    );
  });
}

const entrada = () =>
  folha()?.querySelector<HTMLInputElement>(
    '[data-testid="entrada-fotos-devolucao"]',
  ) as HTMLInputElement;

async function escolher(arquivos: File[]) {
  Object.defineProperty(entrada(), "files", {
    configurable: true,
    value: arquivos,
  });
  await act(async () => {
    entrada().dispatchEvent(new Event("change", { bubbles: true }));
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });
}

async function ateOPassoDasFotos() {
  await montar([item("oi-1", "Tênis", 2)]);
  await clicar(botao("Aumentar Tênis"));
  await clicar(botao("Continuar"));
}

const png = (nome: string, bytes: number) =>
  new File([new Uint8Array(bytes)], nome, { type: "image/png" });

const status = () =>
  folha()?.querySelector<HTMLElement>('[role="status"]')?.textContent;

const rotulosDeRemover = () =>
  Array.from(folha()?.querySelectorAll("button") ?? [])
    .map((b) => b.getAttribute("aria-label") ?? "")
    .filter((r) => r.startsWith("Remover foto"));

const altsDasFotos = () =>
  Array.from(folha()?.querySelectorAll("img") ?? []).map((i) => i.alt);

describe("SolicitarDevolucaoSheet — troca de passo é anunciada", () => {
  it("ao abrir não anuncia nada; Continuar e Voltar anunciam o passo novo", async () => {
    await montar([item("oi-1", "Tênis", 1)]);
    expect(status()).toBe("");
    await clicar(botao("Continuar"));
    expect(status()).toBe("Passo 2 de 4: Por que vai devolver?");
    await clicar(botao("Voltar"));
    expect(status()).toBe("Passo 1 de 4: O que vai voltar?");
  });

  it("Continuar barrado por erro não anuncia passo", async () => {
    await montar([item("oi-1", "Tênis", 1), item("oi-2", "Meia", 1)]);
    await clicar(botao("Continuar"));
    expect(status()).toBe("");
  });
});

describe("SolicitarDevolucaoSheet — fotos com nome individual e aviso ao adicionar", () => {
  it("com três fotos cada botão e cada imagem dizem qual é", async () => {
    await ateOPassoDasFotos();
    await escolher([png("a.png", 10), png("b.png", 10), png("c.png", 10)]);
    expect(rotulosDeRemover()).toEqual([
      "Remover foto 1 de 3",
      "Remover foto 2 de 3",
      "Remover foto 3 de 3",
    ]);
    expect(altsDasFotos()).toEqual([
      "Foto escolhida 1 de 3",
      "Foto escolhida 2 de 3",
      "Foto escolhida 3 de 3",
    ]);
  });

  it("com uma foto só o texto continua simples", async () => {
    await ateOPassoDasFotos();
    await escolher([png("a.png", 10)]);
    expect(rotulosDeRemover()).toEqual(["Remover foto"]);
    expect(altsDasFotos()).toEqual(["Foto escolhida"]);
  });

  it("adicionar foto avisa quantas já estão na lista; adicionar de novo avisa de novo", async () => {
    await ateOPassoDasFotos();
    await escolher([png("a.png", 10)]);
    expect(status()).toBe("Foto adicionada: 1 de 6.");
    await escolher([png("b.png", 10)]);
    expect(status()).toBe("Foto adicionada: 2 de 6.");
  });

  it("tirar e pôr outra com a mesma contagem avisa de novo", async () => {
    await ateOPassoDasFotos();
    await escolher([png("a.png", 10)]);
    await clicar(botao("Remover foto"));
    expect(status()).toBe("");
    await escolher([png("b.png", 10)]);
    expect(status()).toBe("Foto adicionada: 1 de 6.");
  });

  it("foto recusada não anuncia 'adicionada'", async () => {
    redimensionarImagem.mockImplementation(async () =>
      png("reduzida.png", TAMANHO_MAXIMO_DA_FOTO + 1),
    );
    await ateOPassoDasFotos();
    await escolher([png("enorme.png", TAMANHO_MAXIMO_DA_FOTO + 5)]);
    expect(status()).not.toContain("Foto adicionada");
  });
});
