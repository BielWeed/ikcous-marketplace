// @vitest-environment jsdom
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Order } from "@/types";
import postcss from "postcss";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { classesDoCelular } from "./classes-do-celular";

// Só leituras são dubladas; ficha e TODOS os cartões renderizam de verdade.
const estadoDosHooks = vi.hoisted(() => ({
  devolucao: "vazio",
  estorno: "dados",
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: vi.fn(),
    from: () => {
      const consulta = {
        select: () => consulta,
        eq: () => consulta,
        in: () => consulta,
        maybeSingle: () => Promise.resolve({ data: null, error: null }),
      };
      return consulta;
    },
    functions: { invoke: vi.fn() },
    channel: vi.fn(),
    removeChannel: vi.fn(),
  },
}));
vi.mock("@/hooks/useDevolucoesDoPedidoAdmin", () => ({
  useDevolucoesDoPedidoAdmin: () => ({
    devolucoes:
      estadoDosHooks.devolucao === "dados"
        ? [
            {
              id: "devolucao-ficticia",
              protocolo: "DV-FICTICIO",
              status: "solicitada",
              tipo: "arrependimento",
              resolucao_desejada: "reembolso",
              metodo_retorno: "entrega_na_loja",
              valor_itens: 50,
              created_at: "2026-11-01T12:00:00.000Z",
            },
          ]
        : [],
    carregando: estadoDosHooks.devolucao === "carregando",
    erro: estadoDosHooks.devolucao === "erro",
    recarregar: vi.fn(),
  }),
}));
vi.mock("@/hooks/useEstornosDoPedido", () => ({
  useEstornosDoPedido: () => ({
    linhas: [],
    pago: 100,
    devolvido: 0,
    manual: 0,
    emCurso: 0,
    emDuvida: 0,
    disponivel: 100,
    reservadoPorFora: 0,
    carregando: estadoDosHooks.estorno === "carregando",
    pedidoCarregado: estadoDosHooks.estorno !== "carregando",
    erro: estadoDosHooks.estorno === "erro",
    recarregar: vi.fn(),
    solicitarEstorno: vi.fn(),
    enviando: false,
  }),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const caminho = "src/components/admin/orders/OrderDetail.tsx";
const fonte = readFileSync(caminho, "utf8");

// Base 251753360, gerada antes da implementação: 180 literais.
// O CI não precisa do histórico. O hash é só da lista de classes móveis,
// não do arquivo; as caixas relevantes também ficam legíveis abaixo.
// + `break-words` no endereço de retirada do cartão "Retirada na loja" (18/11/2026): só essa classe entra.
// + LOTE-755 (29/11/2026): alvos de toque de 40 px viram 44 px — `h-10` → `h-11`
//   (copiar endereço, Maps, cancelar/salvar/editar rastreio e anotações) e
//   `size-10` → `size-11` (copiar, abrir e editar o código), e `min-w-11` nos dois
//   "X" de cancelar a edição (36 px de largura). Só essas fichas mudam.
// + LOTE-758 (29/11/2026): tela do pedido no desenho aprovado pelo dono
//   (docs/mockups/pedido-hoje-x-novo.png). 180 → 188 literais. Mudaram: título
//   (24 px semibold, número sem `text-admin-gold`), Cancelar (pílula de contorno
//   vermelho), trilha (sem dourado: linha de 2 px e bolinhas novas), WhatsApp
//   (pílula com o glifo oficial no lugar do `MessageCircle`), chip da forma de
//   pagamento, total de 34 px e a caixa da situação (rótulo, valor e selo numa
//   grade). Entraram: a pílula de espera (neutra/âmbar, com `sr-only`).
//   Imprimir, Copiar endereço e Ver no Maps: raio de 12 px (`rounded-[12px]`;
//   `rounded-xl` aqui dá 28 px) e `border-solid` (no Maps também, para seguir
//   igual ao Copiar) nos <button> com contorno — o
//   reset de src/index.css (`button { border: none }`) apagava a borda. As
//   caixas principais (CLASSES_DAS_CAIXAS_NA_BASE) não mudaram.
// + LOTE-768 (29/11/2026): `border-solid` no "Desfazer" do recebimento (o reset
//   de src/index.css apagava o contorno). Só esse literal mudou; continuam 188.
//   Hash anterior: c75ca56b6836ea6b7deb6a58c428cac4d048c08615f4e6505d2e6aef24c18f72.
// + LOTE-778 (29/11/2026): `border-solid` no "Finalizar sem registrar
//   recebimento" e no "Voltar" das janelas de confirmação da ficha
//   (AlertDialogAction/Cancel, mesmo reset). Só esses dois literais mudaram;
//   continuam 188. O mesmo método reproduz o
//   hash anterior no arquivo da base.
//   Hash anterior: 5ff18abd77f052818c4b29c58400a299348b3c820ab8ae18408d1fccc908eb1f.
// + 10/12/2026 (1º pedido pelo celular): a pergunta "Recebeu?" ganhou o botão
//   "Voltar" (AlertDialogCancel, mesmas classes do botão ao lado) e o rodapé
//   dela ganhou `sm:flex-wrap`. 188 → 189 literais; nada mais mudou na ficha.
//   Hash anterior: 7224f8ea007ac043119be491952a819c8e7bb14f224339d2ceff6a0a115d76b9.
const HASH_DAS_CLASSES_MOVEIS =
  "8cdd09448730a92e14e8e86076f2016149e102145d3fcdde0932ee56147e1527";
const CLASSES_DAS_CAIXAS_NA_BASE = [
  "mx-auto w-full max-w-[600px] space-y-4 px-4 pt-5 md:px-6 md:pt-6",
  "space-y-2",
  "flex w-full items-start px-1",
  "space-y-4 p-5",
  "space-y-4 p-5",
  "p-5",
  "divide-y divide-admin-border",
  "mx-auto flex w-full max-w-[600px] items-center gap-2 px-4 py-3",
];

function analisar(texto: string) {
  return ts.createSourceFile(
    caminho,
    texto,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
}

function atributo(
  no: ts.JsxOpeningElement | ts.JsxSelfClosingElement,
  nome: string,
) {
  const prop = no.attributes.properties.find(
    (item) => ts.isJsxAttribute(item) && item.name.getText() === nome,
  );
  return prop &&
    ts.isJsxAttribute(prop) &&
    prop.initializer &&
    ts.isStringLiteral(prop.initializer)
    ? prop.initializer.text
    : "";
}

function literaisDeClasse(no: ts.Node): string[] {
  const lista: string[] = [];
  function visitar(atual: ts.Node) {
    if (ts.isJsxAttribute(atual) && atual.name.getText() === "className") {
      function literal(filho: ts.Node) {
        if (ts.isStringLiteral(filho)) lista.push(filho.text);
        ts.forEachChild(filho, literal);
      }
      if (atual.initializer) literal(atual.initializer);
    }
    ts.forEachChild(atual, visitar);
  }
  visitar(no);
  return lista;
}

function elementos(texto: string) {
  const lista: ts.JsxElement[] = [];
  function visitar(no: ts.Node) {
    if (ts.isJsxElement(no)) lista.push(no);
    ts.forEachChild(no, visitar);
  }
  visitar(analisar(texto));
  return lista;
}

function caixa(texto: string, nome: string) {
  const resultado = elementos(texto).find((no) =>
    nome === "corpo"
      ? atributo(no.openingElement, "className").includes("space-y-4 px-4 pt-5")
      : nome === "barra"
        ? atributo(no.openingElement, "className").includes(
            "items-center gap-2 px-4 py-3",
          )
        : atributo(no.openingElement, "data-testid") === nome,
  );
  if (!resultado) throw new Error(`Caixa não encontrada: ${nome}`);
  return resultado;
}

function filhosDaGrade(texto: string) {
  const filhos: (ts.JsxOpeningElement | ts.JsxSelfClosingElement)[] = [];
  function coletar(no: ts.Node) {
    if (ts.isJsxElement(no)) filhos.push(no.openingElement);
    else if (ts.isJsxSelfClosingElement(no)) filhos.push(no);
    else ts.forEachChild(no, coletar);
  }
  for (const filho of caixa(texto, "corpo").children) coletar(filho);
  return filhos;
}

// Lote 571: o atalho "Etiqueta" do topo (botão novo, só enquanto falta a
// etiqueta) e o alvo dele na lista de envio. Literais NOVOS, em string própria,
// para a lista original de 180 continuar protegida pelo mesmo hash.
// LOTE-768 (29/11/2026): o botao ganhou `border-solid` (o reset de
// src/index.css apagava o contorno). Este literal fica fora do hash dos 188.
const LITERAIS_DO_ATALHO_DA_ETIQUETA = new Set([
  "flex min-h-11 w-full items-center gap-2 rounded-2xl border border-solid border-admin-border bg-admin-raised px-4 py-2 text-left text-sm font-semibold text-zinc-100 transition-colors hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60",
  "size-4 shrink-0 text-amber-300",
  "flex-1",
  "text-xs font-normal text-zinc-400",
  "scroll-mt-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60",
]);

// Atalho da ficha do cancelado para os pedidos cancelados (14/12/2026). Literal
// NOVO, fora da lista de 189.
const LITERAIS_DO_ATALHO_DOS_CANCELADOS = new Set([
  "flex min-h-11 w-full items-center rounded-2xl border border-solid border-admin-border bg-admin-raised px-4 py-2 text-left text-sm font-semibold text-zinc-100 transition-colors hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60",
]);

// LOTE-755 (29/11/2026): os dois "Tentar de novo" pequenos (32 px) ganharam
// `className="h-11"` para o alvo de toque de 44 px. Literais NOVOS, fora da
// lista de 180, como o atalho da etiqueta acima.
const LITERAIS_DO_ALVO_DE_TOQUE = new Set(["h-11"]);

// r0912: "Salvo agora: X" no editor de rastreio (o código salvo em outro
// aparelho aparece antes do 2º "Salvar"). Literal NOVO, fora da lista de 180.
const LITERAIS_DO_RASTREIO_SALVO_AGORA = new Set([
  "break-all text-xs text-admin-gold lg:max-w-lg",
]);

// 1.5.310-A: icone de pacote no item sem foto da ficha (no lugar do LazyImage
// sem src). Literais NOVOS, fora da lista de 189.
const LITERAIS_DO_ITEM_SEM_FOTO = new Set([
  "flex size-12 shrink-0 items-center justify-center rounded-xl border border-indigo-300/20 bg-indigo-300/10 text-indigo-300",
  "size-6",
]);

// 1.5.312 (lote 346): a pergunta "Finalizar o pedido?" da ficha é um painel
// novo da janela de confirmação; os seis literais dele estão fora da lista de 189.
// Alguns repetem texto de literais que já estavam na lista; por isso sai o
// bloco inteiro de seis, achado em sequência, e não cada texto separado.
const LITERAIS_DA_PERGUNTA_DE_FINALIZAR = [
  "min-w-0",
  "text-lg font-bold tracking-tight text-white [overflow-wrap:anywhere]",
  "text-xs text-zinc-400",
  "mt-4 gap-2",
  "min-h-11 rounded-xl border border-solid border-admin-border bg-white/5 px-4 py-2 text-xs font-bold text-zinc-400 hover:bg-white/10 hover:text-white",
  "min-h-11 rounded-xl border-0 bg-foreground px-4 py-2 text-xs font-bold text-background hover:opacity-90 aria-disabled:opacity-60",
];

function semAPerguntaDeFinalizar(literais: string[]): string[] {
  // Os seis literais do painel novo vêm juntos e na ordem do JSX.
  const bloco = LITERAIS_DA_PERGUNTA_DE_FINALIZAR;
  const inicio = literais.findIndex((_, i) =>
    bloco.every((literal, j) => literais[i + j] === literal),
  );
  if (inicio < 0) return literais;
  return [
    ...literais.slice(0, inicio),
    ...literais.slice(inicio + bloco.length),
  ];
}

function conferirPreservacao(texto: string) {
  // Este parágrafo condicional é novo: não existia na lista de 180 literais.
  // A lista original continua protegida pelo mesmo hash, sem mudar a base.
  const classeDoAvisoDeRastreio =
    "mx-auto w-full max-w-[600px] px-4 pb-3 text-xs text-zinc-400 xl:max-w-none xl:px-6";
  const lista = semAPerguntaDeFinalizar(literaisDeClasse(analisar(texto)))
    .filter(
      // A proteção do rótulo vencido só atua no papel, não na tela móvel.
      (literal) =>
        literal !== "print:hidden" &&
        literal !== classeDoAvisoDeRastreio &&
        !LITERAIS_DO_ATALHO_DA_ETIQUETA.has(literal) &&
        !LITERAIS_DO_ATALHO_DOS_CANCELADOS.has(literal) &&
        !LITERAIS_DO_ALVO_DE_TOQUE.has(literal) &&
        !LITERAIS_DO_RASTREIO_SALVO_AGORA.has(literal) &&
        !LITERAIS_DO_ITEM_SEM_FOTO.has(literal),
    )
    .map(classesDoCelular);
  expect(lista, "A quantidade de literais de className mudou").toHaveLength(
    189,
  );
  expect(
    createHash("sha256").update(JSON.stringify(lista)).digest("hex"),
    "Classes móveis mudaram: compare a lista de literais com a base 251753360",
  ).toBe(HASH_DAS_CLASSES_MOVEIS);
  const caixas = [
    caixa(texto, "corpo"),
    elementos(texto).find(
      (no) => no.openingElement.tagName.getText() === "header",
    ),
    elementos(texto).find((no) => no.openingElement.tagName.getText() === "ol"),
    caixa(texto, "bloco-dinheiro"),
    caixa(texto, "bloco-entrega"),
    caixa(texto, "bloco-itens"),
    caixa(texto, "envio-lista"),
    caixa(texto, "barra"),
  ];
  expect(
    caixas
      .flatMap((no) => (no ? literaisDeClasse(no.openingElement) : []))
      .filter((literal) => !LITERAIS_DO_ATALHO_DA_ETIQUETA.has(literal))
      .map(classesDoCelular),
  ).toEqual(CLASSES_DAS_CAIXAS_NA_BASE);
}

function conferirGrade(texto: string) {
  const tokens = atributo(
    caixa(texto, "corpo").openingElement,
    "className",
  ).split(/\s+/);
  for (const token of [
    "xl:max-w-none",
    "xl:grid",
    "xl:grid-cols-2",
    "xl:items-start",
    "xl:gap-6",
    "xl:space-y-0",
    "xl:[&>*]:min-w-0",
    "xl:[&>*]:col-span-2",
  ])
    expect(tokens).toContain(token);
  expect(tokens.filter((token) => /^(lg|2xl):/.test(token))).toEqual([]);
  expect(
    tokens.filter((token) =>
      /^(lg|xl|2xl):(?:hidden|fixed|sticky|top-|overflow-hidden|order-|grid-flow-dense)/.test(
        token,
      ),
    ),
  ).toEqual([]);
}

function conferirDistribuicao(
  grade: Element,
  tokens: string[],
  metades: boolean,
  contexto: string,
) {
  const regras = tokens
    .flatMap((token) => {
      const regra = token.match(/^xl:\[(.+)\]:col-span-(\d+)$/);
      return regra ? [{ seletor: regra[1], span: Number(regra[2]) }] : [];
    })
    .sort((a, b) => (a.seletor === "&>*" ? -1 : b.seletor === "&>*" ? 1 : 0));
  const spans = new Map<Element, number>();
  for (const regra of regras) {
    for (const filho of grade.querySelectorAll(
      regra.seletor.replace("&", ":scope"),
    )) {
      spans.set(filho, regra.span);
    }
  }
  let coluna = 0;
  for (const filho of grade.children) {
    const span = spans.get(filho) ?? 1;
    const ehPar = ["bloco-dinheiro", "bloco-entrega"].includes(
      filho.getAttribute("data-testid") ?? "",
    );
    expect(span, contexto).toBe(ehPar && metades ? 1 : 2);
    if (span === 2) expect(coluna, contexto).toBe(0);
    coluna = (coluna + span) % 2;
  }
  expect(coluna, contexto).toBe(0);
}

async function conferirEstados(texto: string) {
  expect(filhosDaGrade(texto).map((no) => no.tagName.getText())).toEqual([
    "OrderHeader",
    // Atalho para os pedidos cancelados: linha inteira em xl, como o topo.
    "button",
    // Quando a cliente desistiu (ou não deu para conferir), vem logo abaixo do topo.
    "DesistenciaNaFicha",
    // Atalho "Etiqueta" (lote 571): ocupa a linha inteira em xl, como o topo.
    "button",
    "OrderStepperPipeline",
    // Quando existe, o alerta ocupa a largura inteira antes do pagamento.
    "AvisoDeReembolsoEmDobro",
    "OrderFinanceCard",
    "DevolucaoDoPedidoAdminCard",
    "EstornoCard",
    "OrderDeliveryCard",
    // Depois da entrega: não separa o par pagamento | entrega.
    "RegistrarDevolucaoNaLoja",
    "OrderItemsCard",
    "section",
  ]);
  const { OrderDetail } = await import("@/components/admin/orders/OrderDetail");
  const tokens = atributo(
    caixa(texto, "corpo").openingElement,
    "className",
  ).split(/\s+/);
  const pedido: Order = {
    id: "pedido-layout-ficticio",
    customer: {
      name: "Pessoa fictícia",
      whatsapp: "",
      address: "",
      neighborhood: "",
      city: "",
      state: "",
    },
    items: [],
    subtotal: 100,
    shipping: 0,
    discount: 0,
    total: 100,
    paymentMethod: "cash",
    paymentStatus: null,
    status: "pending",
    cancelledAfterShipping: false,
    createdAt: "2026-11-01T12:00:00.000Z",
    updatedAt: "2026-11-01T12:00:00.000Z",
  };
  const cenarios: {
    nome: string;
    pedido?: Partial<Order>;
    devolucao?: string;
    estorno?: string;
    metades: boolean;
    botaoDeDevolucao?: boolean;
  }[] = [
    { nome: "sem pagamento e sem endereço", metades: true },
    { nome: "cancelado", pedido: { status: "cancelled" }, metades: true },
    { nome: "balcão", pedido: { canal: "presencial" }, metades: true },
    {
      nome: "retirada sem endereço",
      pedido: { retiradaNaLoja: true },
      metades: true,
    },
    { nome: "sem rastreio", pedido: { trackingCode: "" }, metades: true },
    {
      nome: "com rastreio",
      pedido: { trackingCode: "AB123456789BR" },
      metades: true,
    },
    {
      nome: "pagamento online pendente",
      pedido: { paymentMethod: "online", paymentStatus: "aguardando" },
      metades: true,
    },
    {
      nome: "entregue sem devolução",
      pedido: { status: "delivered" },
      metades: true,
    },
    {
      // O botão de registrar não pode separar pagamento e entrega.
      nome: "entregue e pago na mão",
      pedido: { status: "delivered", paymentStatus: "recebido_na_entrega" },
      metades: true,
      botaoDeDevolucao: true,
    },
    {
      nome: "devolução carregando",
      pedido: { status: "delivered" },
      devolucao: "carregando",
      metades: true,
    },
    {
      nome: "erro da devolução",
      pedido: { status: "delivered" },
      devolucao: "erro",
      metades: false,
    },
    {
      nome: "devolução preenchida",
      pedido: { status: "delivered" },
      devolucao: "dados",
      metades: false,
    },
    ...["carregando", "erro", "dados"].map((estado) => ({
      nome: `estorno ${estado}`,
      pedido: {
        paymentMethod: "online",
        paymentStatus: "pago",
      } as Partial<Order>,
      estorno: estado,
      metades: false,
    })),
    {
      nome: "produto e dinheiro",
      pedido: {
        status: "delivered",
        paymentMethod: "online",
        paymentStatus: "pago",
      },
      devolucao: "dados",
      estorno: "dados",
      metades: false,
    },
    {
      nome: "produto e dinheiro em erro",
      pedido: {
        status: "delivered",
        paymentMethod: "online",
        paymentStatus: "pago",
      },
      devolucao: "erro",
      estorno: "erro",
      metades: false,
    },
  ];
  for (const cenario of cenarios) {
    estadoDosHooks.devolucao = cenario.devolucao ?? "vazio";
    estadoDosHooks.estorno = cenario.estorno ?? "dados";
    const hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    const raiz = createRoot(hospedeiro);
    try {
      await act(async () => {
        raiz.render(
          createElement(OrderDetail, {
            order: { ...pedido, ...cenario.pedido },
            onStatusChange: vi.fn(),
            active: false,
          }),
        );
      });
      const grade = hospedeiro.querySelector(
        '[data-testid="bloco-dinheiro"]',
      )?.parentElement;
      expect(grade, cenario.nome).not.toBeNull();
      if (!grade) throw new Error("Grade não renderizada");
      expect(grade.className).toBe(
        atributo(caixa(fonte, "corpo").openingElement, "className"),
      );
      expect(
        grade.querySelector(':scope > [data-testid="bloco-entrega"]'),
      ).not.toBeNull();
      expect(
        grade.querySelector(':scope > [data-testid="bloco-itens"]'),
      ).not.toBeNull();
      expect(
        [...grade.querySelectorAll(":scope > button")].some(
          (b) => b.textContent === "Registrar devolução",
        ),
        cenario.nome,
      ).toBe(cenario.botaoDeDevolucao ?? false);
      // Os nós e atributos são dos componentes REAIS, nunca fabricados no teste.
      conferirDistribuicao(grade, tokens, cenario.metades, cenario.nome);
    } finally {
      await act(async () => {
        raiz.unmount();
      });
      hospedeiro.remove();
    }
  }
}

describe("P28 — Ficha do pedido no computador", () => {
  it("o PostCSS lê o CSS desktop importado pela tela de Pedidos", () => {
    const arquivo = "src/views/admin/pedidos-desktop.css";
    // Compilar as classes Tailwind da ficha não verifica este arquivo separado.
    expect(() =>
      postcss.parse(readFileSync(arquivo, "utf8"), { from: arquivo }),
    ).not.toThrow();
  });

  it("preserva os 189 literais móveis, incluindo as caixas principais", () => {
    conferirPreservacao(fonte);
    expect(() =>
      conferirPreservacao(
        fonte.replace("space-y-4 px-4 pt-5", "space-y-5 px-4 pt-5"),
      ),
    ).toThrow();
  });

  it("abre a largura e divide só em xl, sem alterar 1024–1279", () => {
    conferirGrade(fonte);
    expect(() =>
      conferirGrade(fonte.replace("xl:grid-cols-2", "lg:grid-cols-2")),
    ).toThrow();
  });

  it("enumera os filhos e aplica seletores no DOM real em todos os estados", async () => {
    await conferirEstados(fonte);
    await expect(
      conferirEstados(fonte.replace("xl:[&>*]:col-span-2", "")),
    ).rejects.toThrow();
  });

  it("mantém ações sticky no topo e alinha a barra com o corpo em xl", () => {
    const barra = caixa(fonte, "barra");
    const pai = barra.parent;
    expect(ts.isJsxElement(pai)).toBe(true);
    if (!ts.isJsxElement(pai)) throw new Error("Barra sem pai");
    expect(atributo(pai.openingElement, "className")).toBe(
      "sticky top-0 z-40 border-b border-admin-border bg-admin-bg",
    );
    const tokens = atributo(barra.openingElement, "className").split(/\s+/);
    expect(tokens).toContain("xl:max-w-none");
    expect(tokens).toContain("xl:px-6");
    expect(tokens.filter((token) => token.startsWith("lg:"))).toEqual([]);
    expect(fonte).toContain("fade-in lg:pb-28");
  });

  it("emite CSS real apenas em 1280 para a grade, spans e largura", async () => {
    const exigir = createRequire(import.meta.url);
    const tailwind = exigir("tailwindcss");
    const classes = [
      atributo(caixa(fonte, "corpo").openingElement, "className"),
      atributo(caixa(fonte, "barra").openingElement, "className"),
    ]
      .join(" ")
      .split(/\s+/)
      .filter((token) => /^(lg|xl|2xl):/.test(token))
      .join(" ");
    const resultado = await postcss([
      tailwind({
        content: [{ raw: `<div class="${classes}"></div>`, extension: "html" }],
        corePlugins: { preflight: false },
      }),
    ]).process("@tailwind utilities;", { from: undefined });
    const declaracoes: string[] = [];
    resultado.root.walkAtRules("media", (media) => {
      expect(media.params).toBe("(min-width: 1280px)");
      media.walkDecls((decl) => {
        declaracoes.push(`${decl.prop}: ${decl.value}`);
      });
    });
    for (const valor of [
      "max-width: none",
      "display: grid",
      "grid-template-columns: repeat(2, minmax(0, 1fr))",
      "gap: 1.5rem",
      "min-width: 0px",
      "grid-column: span 2 / span 2",
      "grid-column: span 1 / span 1",
      "padding-left: 1.5rem",
      "padding-right: 1.5rem",
      "--tw-space-y-reverse: 0",
    ])
      expect(declaracoes).toContain(valor);
    const pares: string[] = [];
    resultado.root.walkRules((regra) => {
      regra.walkDecls("grid-column", (decl) => {
        if (decl.value === "span 1 / span 1") pares.push(regra.selector);
      });
    });
    expect(pares).toHaveLength(2);
    expect(
      pares.some((seletor) =>
        seletor.endsWith(
          ">[data-testid=bloco-dinheiro]:has(+[data-testid=bloco-entrega])",
        ),
      ),
    ).toBe(true);
    expect(
      pares.some((seletor) =>
        seletor.endsWith(
          ">[data-testid=bloco-dinheiro]+[data-testid=bloco-entrega]",
        ),
      ),
    ).toBe(true);
  });
});
