// @vitest-environment jsdom
//
// Os passos e links oficiais de cada transportadora aparecem no primeiro
// passo, que abre junto com a folha. A navegação continua no mesmo guia.
import { GuiaDaChaveDoProvedor } from "@/components/admin/settings/GuiaDaChaveDoProvedor";
import type { ProvedorFrete } from "@/components/admin/settings/TransportadorasCard";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let raiz: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  raiz = createRoot(host);
});

afterEach(() => {
  act(() => raiz.unmount());
  host.remove();
});

const campos = { credenciais: null, cotacao: null, servicos: null };

function montar(provider: ProvedorFrete) {
  act(() => {
    raiz.render(<GuiaDaChaveDoProvedor {...campos} provider={provider} />);
  });
}

function painelAtivo(guia: ParentNode) {
  return guia.querySelector<HTMLElement>("[data-etapa-guia]:not([hidden])")!;
}

function clicar(guia: ParentNode, texto: string) {
  const botao = [...guia.querySelectorAll<HTMLButtonElement>("button")].find(
    (el) => el.textContent?.trim() === texto && !el.closest("[hidden]"),
  );
  expect(botao).toBeDefined();
  act(() => botao!.click());
}
const passos = () =>
  [...host.querySelectorAll("ol > li")].map((li) => li.textContent);
const link = () => host.querySelector("a[data-doc-guia]") as HTMLAnchorElement;
const nota = () => host.querySelector("details p");

const MELHOR_ENVIO = [
  "Acesse o painel do Melhor Envio e faça login.",
  'No menu à esquerda, clique em "Integrações" e depois em "Permissões de Acesso".',
  'Clique no botão "GERAR NOVO TOKEN".',
  'Marque "Li e concordo com as condições descritas acima" e clique em "Avançar".',
  'Dê um nome para o token (ex.: o nome da sua loja) no campo "Nome".',
  'Clique em "Selecionar todos" — garante que cotação e etiqueta funcionem juntas.',
  'Clique em "GERAR TOKEN".',
  'Clique em "COPIAR TOKEN" e cole aqui embaixo. Ele só aparece nesta tela, uma vez só — se sair sem copiar, precisa gerar outro.',
];

const SUPERFRETE = [
  'Faça login na SuperFrete e abra a página de integrações: "web.superfrete.com/#/integrations" (com o Modo de teste ligado: "sandbox.superfrete.com/#/integrations").',
  'Clique em "Integrar em Desenvolvedores".',
  "Confirme a ação quando a tela pedir.",
  "Copie o token mostrado e cole aqui embaixo.",
];

const FRENET = [
  'No site da Frenet, clique em "ACESSAR MEU PAINEL" e faça login.',
  "No canto superior direito, clique no ícone de usuário.",
  'Selecione "DADOS CADASTRAIS".',
  'Na seção "Chaves de acesso", copie o token do campo "TOKEN".',
  "Cole aqui embaixo.",
];

describe("GuiaDaChaveDoProvedor: o passo a passo de cada provedor", () => {
  it("Melhor Envio: oito passos, na ordem, e a nota do ambiente de teste", () => {
    montar("melhor_envio");
    expect(passos()).toEqual(MELHOR_ENVIO);
    expect(nota()?.textContent).toBe(
      'Com o "Modo de teste" ligado aqui, gere o token no Melhor Envio de testes ("sandbox.melhorenvio.com.br"). Um token do ambiente errado não funciona.',
    );
    expect(link().textContent).toBe("Ver a instrução oficial do Melhor Envio");
    expect(link().getAttribute("href")).toBe(
      "https://centraldeajuda.melhorenvio.com.br/hc/pt-br/articles/31220417726228-Integra%C3%A7%C3%A3o-Magento-1-Inser%C3%A7%C3%A3o-do-Token",
    );
  });

  it("SuperFrete: quatro passos com os dois endereços (produção e teste) e a nota dos tokens diferentes", () => {
    montar("superfrete");
    expect(passos()).toEqual(SUPERFRETE);
    expect(nota()?.textContent).toBe(
      'Produção e modo de teste usam tokens DIFERENTES — gere o token no mesmo ambiente que está marcado em "Modo de teste" acima. Um token do ambiente errado não cota.',
    );
    expect(link().textContent).toBe("Ver a documentação oficial da SuperFrete");
    expect(link().getAttribute("href")).toBe(
      "https://superfrete.readme.io/reference/primeiros-passos",
    );
  });

  it("Frenet: cinco passos, SEM nota, e o link da Central de Ajuda", () => {
    montar("frenet");
    expect(passos()).toEqual(FRENET);
    expect(nota()).toBeNull();
    expect(link().textContent).toBe("Ver a instrução oficial da Frenet");
    expect(link().getAttribute("href")).toBe(
      "https://ajuda.frenet.com.br/knowledge-base/api-frenet",
    );
  });

  it("cada provedor desenha um guia (nenhum cai no 'nada')", () => {
    for (const provedor of ["melhor_envio", "superfrete", "frenet"] as const) {
      montar(provedor);
      expect(host.querySelector("button")).not.toBeNull();
      expect(painelAtivo(host).textContent).toContain("Pegue e cole a chave");
    }
  });

  it("provedor sem guia não desenha nada (nem o botão)", () => {
    montar("provedor_que_nao_existe" as unknown as ProvedorFrete);
    expect(host.innerHTML).toBe("");
  });
});

describe("GuiaDaChaveDoProvedor: o link oficial", () => {
  it("abre em outra aba e NÃO entrega a janela de origem ao site de fora", () => {
    montar("frenet");
    expect(link().getAttribute("target")).toBe("_blank");
    const rel = (link().getAttribute("rel") ?? "").split(/\s+/);
    expect(rel).toContain("noopener");
    expect(rel).toContain("noreferrer");
  });
});

describe("GuiaDaChaveDoProvedor: navegação", () => {
  it("mostra o primeiro passo e permite rever as instruções ao voltar", () => {
    montar("frenet");
    expect(painelAtivo(host).getAttribute("data-etapa-guia")).toBe("0");
    expect(painelAtivo(host).contains(link())).toBe(true);
    const detalhes = host.querySelector("details")!;
    expect(detalhes.open).toBe(false);
    detalhes.open = true;

    clicar(host, "Continuar para o teste");
    expect(painelAtivo(host).getAttribute("data-etapa-guia")).toBe("1");
    clicar(host, "Voltar");
    expect(painelAtivo(host).contains(detalhes)).toBe(true);
    expect(detalhes.open).toBe(true);
  });

  it("mantém a navegação independente entre dois guias montados", () => {
    act(() => {
      raiz.render(
        <>
          <GuiaDaChaveDoProvedor {...campos} provider="frenet" />
          <GuiaDaChaveDoProvedor {...campos} provider="superfrete" />
        </>,
      );
    });
    const [frenet, superfrete] = [...host.querySelectorAll("section")];
    expect(frenet.id).toBe("guia-frete-frenet");
    expect(superfrete.id).toBe("guia-frete-superfrete");

    clicar(frenet, "Continuar para o teste");
    clicar(frenet, "Continuar para os serviços");
    expect(painelAtivo(frenet).getAttribute("data-etapa-guia")).toBe("2");
    expect(painelAtivo(superfrete).getAttribute("data-etapa-guia")).toBe("0");
  });
});
