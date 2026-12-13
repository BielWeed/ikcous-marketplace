// @vitest-environment jsdom
//
// Celular deitado com o teclado aberto sobra ~160 px de área visível:
// cabeçalho e rodapé fixos comiam tudo e o campo digitado ficava com 16 px
// (responder pergunta, folhas das Vitrines/devolução e escolher categoria).
// Deitado (altura <= 500 px) e com o teclado aberto, a folha INTEIRA rola, e
// segue assim até fechar: tocar num botão fecha o teclado, e devolver a rolagem
// ao corpo no meio do toque fazia o botão saltar (o segundo toque caía no X).
// Em pé ou sem o teclado ter aberto na folha, só o corpo rola, como sempre.
// O jsdom não calcula layout nem `@media`: aqui se prova o contrato (quais
// classes a folha ganha); a medida em px foi feita num Chrome sem janela.
import { FolhaDeResposta } from "@/components/admin/atendimento/FolhaDeResposta";
import { CampoDeCategoria } from "@/components/admin/products/CampoDeCategoria";
import { FolhaInferior } from "@/components/admin/vitrines/FolhaInferior";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let teclado = { altura: 0, alturaVisivel: 0 };
vi.mock("@/hooks/useAlturaDoTeclado", () => ({
  useAlturaDoTeclado: () => teclado,
}));

const DEITADO = "[@media(max-height:500px)]:";
/** Em pé nada muda: o corpo nunca perde a rolagem própria de sempre. */
const ROLAGEM_DE_SEMPRE = ["min-h-0", "flex-1", "overflow-y-auto"];

let raiz: Root;
let hospedeiro: HTMLDivElement;

beforeEach(() => {
  teclado = { altura: 0, alturaVisivel: 0 };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, json: async () => [] })),
  );
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});
afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const montarResposta = (aberta = true) =>
  act(async () => {
    raiz.render(
      <FolhaDeResposta
        aberta={aberta}
        aoFechar={vi.fn()}
        cliente="Cliente Teste"
        produto="Produto de Teste"
        pergunta="Tem em estoque?"
        resposta="rascunho"
        aoMudarResposta={vi.fn()}
        aoPublicar={vi.fn()}
        enviando={false}
        semConexao={false}
      />,
    );
  });

const montarInferior = (aberta = true) =>
  act(async () => {
    raiz.render(
      <FolhaInferior
        aberta={aberta}
        titulo="Nova vitrine"
        descricao="Escolha o nome"
        aoFechar={vi.fn()}
        rodape={<button type="button">Criar vitrine</button>}
        aviso={<p>Recusa do servidor</p>}
      >
        <input aria-label="Nome da vitrine" />
      </FolhaInferior>,
    );
  });

const montarCategoria = async (aberta = true) => {
  await act(async () => {
    raiz.render(
      <CampoDeCategoria
        aberta={aberta}
        valor=""
        nomes={Array.from({ length: 8 }, (_, i) => ({
          id: `c${i}`,
          nome: `Categoria ${i}`,
        }))}
        aoEscolher={vi.fn()}
        aoCriar={vi.fn()}
        aoGerenciar={vi.fn()}
        categoriaDoRascunhoQueSumiu={null}
      />,
    );
  });
};

const um = (seletor: string) => {
  const el = document.querySelector<HTMLElement>(seletor);
  if (!el) throw new Error(`não montou: ${seletor}`);
  return el;
};

/** Quem rola a folha inteira (cabeçalho, corpo e rodapé) quando deitado. */
function quemRolaTudo(corpo: HTMLElement): HTMLElement | null {
  let el = corpo.parentElement;
  while (el) {
    if (
      el.classList.contains(`${DEITADO}overflow-y-auto`) &&
      el.querySelector('[data-slot="sheet-header"]') &&
      el.querySelector('[data-slot="sheet-footer"]')
    ) {
      return el;
    }
    el = el.parentElement;
  }
  return null;
}

describe.each([
  {
    nome: "Responder pergunta",
    montar: montarResposta,
    corpo: () => um(".clientes-resposta-corpo"),
    campo: () => um("#merchant-answer"),
  },
  {
    nome: "Folha das Vitrines e da devolução",
    montar: montarInferior,
    corpo: () => um("[data-ajuste-vitrine-corpo]"),
    campo: () => um('input[aria-label="Nome da vitrine"]'),
  },
  {
    nome: "Escolher categoria",
    montar: montarCategoria,
    corpo: () =>
      um('input[aria-label="Buscar categoria"]').parentElement
        ?.parentElement as HTMLElement,
    campo: () => um('input[aria-label="Buscar categoria"]'),
  },
])("$nome — teclado aberto", ({ montar, corpo, campo }) => {
  /** Como no aparelho: o campo ganha o foco e só então o teclado sobe. */
  const abrirTeclado = async () => {
    await act(async () => campo().focus());
    teclado = { altura: 230, alturaVisivel: 160 };
    await montar();
  };
  /** Tocar fora do campo tira o foco e o teclado desce. */
  const fecharTeclado = async () => {
    await act(async () => (document.activeElement as HTMLElement).blur());
    teclado = { altura: 0, alturaVisivel: 0 };
    await montar();
  };

  it("sem teclado: só o corpo rola; cabeçalho e rodapé ficam fixos", async () => {
    await montar();
    expect(quemRolaTudo(corpo())).toBeNull();
    expect(corpo().className).not.toContain(DEITADO);
    expect([...corpo().classList]).toEqual(
      expect.arrayContaining(ROLAGEM_DE_SEMPRE),
    );
  });

  it("com teclado: deitado a folha inteira rola; em pé segue como sempre", async () => {
    teclado = { altura: 230, alturaVisivel: 160 };
    await montar();
    expect(quemRolaTudo(corpo())).not.toBeNull();
    expect([...corpo().classList]).toEqual(
      expect.arrayContaining([
        `${DEITADO}flex-none`,
        `${DEITADO}overflow-visible`,
        ...ROLAGEM_DE_SEMPRE,
      ]),
    );
  });

  it("o teclado fecha e a folha continua rolando inteira: nada salta no toque", async () => {
    await montar();
    await abrirTeclado();
    await fecharTeclado();
    expect(quemRolaTudo(corpo())).not.toBeNull();
    expect([...corpo().classList]).toEqual(
      expect.arrayContaining([
        `${DEITADO}flex-none`,
        `${DEITADO}overflow-visible`,
      ]),
    );
  });

  it("fechar e reabrir a folha começa limpo", async () => {
    await montar();
    await abrirTeclado();
    await fecharTeclado();
    await montar(false);
    await montar();
    expect(quemRolaTudo(corpo())).toBeNull();
    expect(corpo().className).not.toContain(DEITADO);
  });

  it("teclado de um campo de fora, ainda descendo na abertura, não prende", async () => {
    teclado = { altura: 230, alturaVisivel: 160 };
    await montar();
    teclado = { altura: 0, alturaVisivel: 0 };
    await montar();
    expect(quemRolaTudo(corpo())).toBeNull();
    expect(corpo().className).not.toContain(DEITADO);
  });
});
