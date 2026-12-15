// @vitest-environment jsdom
//
// O hook que junta as quatro fontes de aviso do lojista (pedido, pergunta,
// avaliacao, estoque) numa lista so.
//
// A regra que este arquivo existe para prender e a de FALHA PARCIAL: cada
// consulta e independente, e uma que cai nao pode derrubar a tela. Tela de
// avisos em branco por causa de uma consulta e pior que tela incompleta e
// honesta — o lojista deixa de ver o pedido que estava esperando por causa
// de uma tabela de avaliacoes com problema.
//
// A segunda regra e a do CRACHA: nem todo aviso conta na bolinha. Estoque
// baixo so termina se o lojista repuser, entao ele fica na lista mas fora
// da contagem. Por isso os casos abaixo assertam `quantidadeNoCracha` e
// `avisos.length` na MESMA rodada, com valores diferentes de proposito:
// asserir so um dos dois deixaria passar um `avisos.length` no lugar do
// filtro.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  FILTRO_POSTGREST_PARA_PREPARAR,
  STATUS_PARA_PREPARAR,
} from "@/lib/pedidos-para-preparar";
import {
  FILTRO_POSTGREST_PAGAMENTO_NA_ENTREGA,
  JANELA_DE_RECEBIMENTO_DIAS,
  TETO_DE_RECEBIMENTOS,
  inicioDaJanelaDeRecebimento,
} from "@/lib/recebimentos-por-marcar";

// Reatribuiveis e lidos no momento da consulta: e assim que um caso troca
// uma fonte por uma que falha sem remontar o dible inteiro.
let RESPOSTA_PEDIDOS: unknown = { data: [], error: null };
let RESPOSTA_PERGUNTAS: unknown = { data: { total_count: 0 }, error: null };
// Quinta fonte (plano 2026-09-26): `admin_devolucoes_listar` com a contagem
// por status — so `solicitada` acende o sino.
let RESPOSTA_DEVOLUCOES: unknown = {
  data: { total: 0, contagem: { solicitada: 0 }, itens: [] },
  error: null,
};
let RESPOSTA_DESISTENCIAS: unknown = {
  data: { total: 0, itens: [] },
  error: null,
};
let RESPOSTA_AVALIACOES: unknown = { data: [], error: null };
// Nome do produto de cada avaliacao: lido PELO ID em `vw_produtos_admin`, sem
// depender da lista de estoque (que traz so os produtos acabando).
let RESPOSTA_NOMES: unknown = { data: [], error: null };
// Sexta fonte (14/10/2026): cancelamentos do CLIENTE, lidos do historico do
// pedido (so o administrador le a linha dos outros), mais os papeis dos
// autores (`profiles`) para excluir o admin.
let RESPOSTA_CANCELAMENTOS: unknown = { data: [], error: null };
let RESPOSTA_PERFIS: unknown = { data: [], error: null };
const FILTROS_DO_HISTORICO: Array<[string, ...unknown[]]> = [];
// Setima fonte (14/10/2026): quantos pedidos de privacidade seguem abertos —
// uma consulta `head` que so devolve `count`.
let RESPOSTA_PRIVACIDADE: unknown = { data: null, count: 0, error: null };
// Os `.eq` pedidos a `pedidos_de_privacidade`: o dible devolve a resposta sem
// olhar o filtro, entao e por aqui que se prova que a contagem e so dos ABERTOS.
const FILTROS_DA_PRIVACIDADE: Array<[string, unknown]> = [];
// Setima fonte (14/10/2026): pedidos entregues, pagos na entrega, sem
// recebimento marcado. Lidos de `marketplace_orders` (a mesma tabela dos
// pedidos pendentes), distinguidos pelo `.eq("status", "delivered")`.
let RESPOSTA_RECEBIMENTOS: unknown = { data: [], error: null };
// Nona fonte (29/11/2026): pedido cancelado com pagamento que chegou depois
// (`pago_apos_expirar`). Tambem le `marketplace_orders`; o que a distingue e'
// o `.eq("payment_status", "pago_apos_expirar")`.
let RESPOSTA_PAGOS_DEPOIS: unknown = { data: [], count: 0, error: null };
// A janela do sino segue `politica_devolucao` (15/10/2026). `null` = a leitura
// da configuracao nao trouxe nada (o hook tem de cair em 365 dias).
let RESPOSTA_POLITICA: unknown = { data: null, error: null };
let POLITICA_LANCA = false;
const CONSULTAS_DE_PEDIDOS: Array<Array<[string, ...unknown[]]>> = [];
// Ligado, o dible devolve de cada pedido SO as colunas do `select`, como o
// banco: coluna esquecida na consulta some do aviso tambem no teste.
let PROJETAR_PEDIDOS = false;
// Os filtros de cada consulta a `reviews`, na ordem (select incluso): a lista
// de avaliacoes sem resposta tem de pedir ordem e teto, senao o servidor corta
// sozinho em 1.000 e sem criterio.
const CONSULTAS_DE_AVALIACOES: Array<Array<[string, ...unknown[]]>> = [];

// `loadProducts` do useProducts engole o erro e devolve `null`. `null` aqui
// NAO e "zero produtos", e "nao sei" — e o hook tem de tratar como falha.
let RESPOSTA_PRODUTOS: unknown = { products: [], total: 0 };

const CHAMADAS_DE_IN: Array<[string, string[]]> = [];
const CHAMADAS_DE_OR: string[] = [];
// Pedidos com PIX/cartao ainda nao pago (status aberto e `aguardando`): o
// dible do banco so os devolve se a consulta NAO aplicar o `.or` da regra
// unica "para preparar" (onda F, F2b). Vazio por padrao.
let PIX_AGUARDANDO_NO_BANCO: unknown[] = [];
let tabelasConsultadas: string[] = [];

const { loadProductsFalso } = vi.hoisted(() => ({
  loadProductsFalso: vi.fn(),
}));

function criarBuilder(tabela: string) {
  const builder: Record<string, unknown> = {};
  // Setima fonte (14/10/2026): pedidos ENTREGUES, pagos na entrega, sem
  // recebimento marcado. E' uma consulta a `marketplace_orders` como a dos
  // pedidos pendentes; o que a distingue e' o `.eq("status", "delivered")`.
  // `calls` guarda todos os filtros DESTA consulta, na ordem.
  const calls: Array<[string, ...unknown[]]> = [];
  if (tabela === "marketplace_orders") CONSULTAS_DE_PEDIDOS.push(calls);
  if (tabela === "reviews") CONSULTAS_DE_AVALIACOES.push(calls);
  const ehRecebimento = () =>
    calls.some(
      (c) => c[0] === "eq" && c[1] === "status" && c[2] === "delivered",
    );
  const ehPagoDepois = () =>
    calls.some(
      (c) =>
        c[0] === "eq" &&
        c[1] === "payment_status" &&
        c[2] === "pago_apos_expirar",
    );
  // As pendências sem prazo (`@/lib/pendencias-do-painel`) têm suíte própria
  // (`pendencias-a-vista-no-painel`): aqui o banco não tem nenhuma.
  const ehPendencia = () =>
    tabela === "devolucoes" ||
    calls.some(
      (c) => c[0] === "eq" && c[1] === "status" && c[2] === "cancelled",
    );
  builder.select = vi.fn((...argumentos: unknown[]) => {
    if (tabela === "reviews" || tabela === "marketplace_orders") {
      calls.push(["select", ...argumentos]);
    }
    if (tabela === "marketplace_order_history") {
      FILTROS_DO_HISTORICO.push(["select", ...argumentos]);
    }
    return builder;
  });
  builder.maybeSingle = vi.fn(() =>
    POLITICA_LANCA
      ? Promise.reject(new Error("rede caiu"))
      : Promise.resolve(RESPOSTA_POLITICA),
  );
  builder.in = vi.fn((coluna: string, valores: readonly string[]) => {
    calls.push(["in", coluna, valores]);
    CHAMADAS_DE_IN.push([coluna, [...valores]]);
    return builder;
  });
  let filtrouOPagamento = false;
  builder.or = vi.fn((filtro: string) => {
    calls.push(["or", filtro]);
    CHAMADAS_DE_OR.push(filtro);
    if (filtro === FILTRO_POSTGREST_PARA_PREPARAR) filtrouOPagamento = true;
    return builder;
  });
  builder.is = vi.fn((...argumentos: unknown[]) => {
    calls.push(["is", ...argumentos]);
    return builder;
  });
  const registrar = (nome: string) =>
    vi.fn((...argumentos: unknown[]) => {
      calls.push([nome, ...argumentos]);
      if (tabela === "marketplace_order_history") {
        FILTROS_DO_HISTORICO.push([nome, ...argumentos]);
      }
      return builder;
    });
  builder.eq = vi.fn((coluna: string, valor: unknown) => {
    calls.push(["eq", coluna, valor]);
    if (tabela === "marketplace_order_history") {
      FILTROS_DO_HISTORICO.push(["eq", coluna, valor]);
    }
    if (tabela === "pedidos_de_privacidade") {
      FILTROS_DA_PRIVACIDADE.push([coluna, valor]);
    }
    return builder;
  });
  builder.not = registrar("not");
  builder.gte = registrar("gte");
  builder.order = registrar("order");
  builder.limit = registrar("limit");
  builder.range = registrar("range");
  const respostaDosRecebimentos = () => {
    const resposta = RESPOSTA_RECEBIMENTOS as { data?: unknown };
    if (!Array.isArray(resposta.data)) return resposta;
    const faixa = calls.find((c) => c[0] === "range");
    const limite = calls.find((c) => c[0] === "limit");
    return {
      ...resposta,
      data: faixa
        ? resposta.data.slice(Number(faixa[1]), Number(faixa[2]) + 1)
        : resposta.data.slice(0, Number(limite?.[1])),
    };
  };
  const respostaDosPedidos = () => {
    let resposta = RESPOSTA_PEDIDOS as { data: unknown; error: unknown };
    if (PROJETAR_PEDIDOS && Array.isArray(resposta.data)) {
      const colunas = String(calls.find((c) => c[0] === "select")?.[1])
        .split(",")
        .map((coluna) => coluna.trim());
      resposta = {
        ...resposta,
        data: resposta.data.map((linha: Record<string, unknown>) =>
          Object.fromEntries(
            Object.entries(linha).filter(([chave]) => colunas.includes(chave)),
          ),
        ),
      };
    }
    if (filtrouOPagamento || !Array.isArray(resposta.data)) return resposta;
    return {
      ...resposta,
      data: [...resposta.data, ...PIX_AGUARDANDO_NO_BANCO],
    };
  };
  // biome-ignore lint/suspicious/noThenProperty: dible do query builder thenable do Supabase — mesmo padrao de sino-do-painel-leva-onde-o-alerta-aponta.
  builder.then = (resolve: unknown, reject?: unknown) =>
    Promise.resolve(
      tabela === "reviews"
        ? RESPOSTA_AVALIACOES
        : tabela === "vw_produtos_admin"
          ? RESPOSTA_NOMES
          : tabela === "marketplace_order_history"
            ? RESPOSTA_CANCELAMENTOS
            : tabela === "profiles"
              ? RESPOSTA_PERFIS
              : tabela === "pedidos_de_privacidade"
                ? RESPOSTA_PRIVACIDADE
                : ehRecebimento()
                  ? respostaDosRecebimentos()
                  : ehPagoDepois()
                    ? RESPOSTA_PAGOS_DEPOIS
                    : ehPendencia()
                      ? { data: [], count: 0, error: null }
                      : respostaDosPedidos(),
    ).then(resolve as never, reject as never);
  return builder;
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: vi.fn((tabela: string) => {
      tabelasConsultadas.push(tabela);
      return criarBuilder(tabela);
    }),
    rpc: vi.fn((nome: string) =>
      Promise.resolve(
        nome === "admin_desistencias_listar"
          ? RESPOSTA_DESISTENCIAS
          : nome === "admin_devolucoes_listar"
            ? RESPOSTA_DEVOLUCOES
            : RESPOSTA_PERGUNTAS,
      ),
    ),
  },
}));

// `loadProducts` precisa ter identidade ESTAVEL entre renderizacoes: o
// `buscar` do hook depende dele, e o efeito de montagem depende do `buscar`.
// Uma funcao nova a cada render faria o efeito disparar para sempre. No
// codigo real ele e um `useCallback`; aqui e uma so, criada uma vez.
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ loadProducts: loadProductsFalso }),
}));

// @ts-expect-error flag interna do React, sem tipo publico — mesmo padrao
// dos vizinhos deste diretorio.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

interface AvisoLido {
  id: string;
  tipo: string;
  contaNoCracha: boolean;
  titulo: string;
  detalhe: string;
}
interface LeituraDoHook {
  avisos: AvisoLido[];
  quantidadeNoCracha: number;
  carregando: boolean;
  fontesComFalha: string[];
  listasCortadas: string[];
  recarregar: () => void;
}

const raizes: Array<{ unmount: () => void }> = [];

async function montarSonda() {
  const { useAvisosDoLojista } = await import("@/hooks/useAvisosDoLojista");
  const leituras: LeituraDoHook[] = [];

  function Sonda() {
    leituras.push(useAvisosDoLojista() as unknown as LeituraDoHook);
    return null;
  }

  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  raizes.push(root);

  await act(async () => {
    root.render(createElement(Sonda));
  });
  // Segunda passada: a primeira solta o `render`, esta drena as promessas
  // das quatro consultas e o `setState` que vem depois delas.
  await act(async () => {});

  return {
    leituras,
    atual: () => leituras[leituras.length - 1],
  };
}

function pedidoDeExemplo() {
  return {
    id: "ped-1",
    customer_name: "Maria",
    total: 90,
    created_at: "2026-08-24T10:00:00.000Z",
  };
}

function avaliacaoDeExemplo() {
  return {
    id: "av-1",
    product_id: "prod-1",
    rating: 2,
    created_at: "2026-08-24T09:00:00.000Z",
  };
}

function produtoDeExemplo(extra: Record<string, unknown> = {}) {
  return {
    id: "prod-1",
    name: "Caneta 3D",
    stock: 1,
    estoqueMinimo: null,
    isActive: true,
    createdAt: "2026-08-20T10:00:00.000Z",
    ...extra,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  CHAMADAS_DE_IN.length = 0;
  CHAMADAS_DE_OR.length = 0;
  PIX_AGUARDANDO_NO_BANCO = [];
  tabelasConsultadas = [];
  FILTROS_DO_HISTORICO.length = 0;
  FILTROS_DA_PRIVACIDADE.length = 0;
  CONSULTAS_DE_PEDIDOS.length = 0;
  CONSULTAS_DE_AVALIACOES.length = 0;
  RESPOSTA_RECEBIMENTOS = { data: [], error: null };
  RESPOSTA_PAGOS_DEPOIS = { data: [], count: 0, error: null };
  RESPOSTA_POLITICA = { data: null, error: null };
  POLITICA_LANCA = false;
  PROJETAR_PEDIDOS = false;
  RESPOSTA_CANCELAMENTOS = { data: [], error: null };
  RESPOSTA_PERFIS = { data: [], error: null };
  RESPOSTA_PRIVACIDADE = { data: null, count: 0, error: null };
  RESPOSTA_PEDIDOS = { data: [pedidoDeExemplo()], error: null };
  RESPOSTA_PERGUNTAS = { data: { total_count: 3 }, error: null };
  RESPOSTA_AVALIACOES = { data: [avaliacaoDeExemplo()], error: null };
  RESPOSTA_NOMES = { data: [], error: null };
  RESPOSTA_PRODUTOS = { products: [produtoDeExemplo()], total: 1 };
  RESPOSTA_DESISTENCIAS = { data: { total: 0, itens: [] }, error: null };
  RESPOSTA_DEVOLUCOES = {
    data: { total: 0, contagem: { solicitada: 0 }, itens: [] },
    error: null,
  };
  loadProductsFalso.mockImplementation(() =>
    Promise.resolve(RESPOSTA_PRODUTOS),
  );
});

afterEach(() => {
  for (const raiz of raizes.splice(0)) {
    act(() => {
      raiz.unmount();
    });
  }
  document.body.innerHTML = "";
});

describe("useAvisosDoLojista", () => {
  it("com as quatro fontes respondendo, a lista tem os quatro tipos", async () => {
    const { atual } = await montarSonda();

    expect(atual().carregando).toBe(false);
    expect(new Set(atual().avisos.map((a) => a.tipo))).toEqual(
      new Set(["pedido", "pergunta", "avaliacao", "estoque"]),
    );
    expect(atual().fontesComFalha).toEqual([]);
  });

  it("consulta os pedidos com os status de acao pendente do painel", async () => {
    await montarSonda();

    expect(CHAMADAS_DE_IN).toContainEqual([
      "status",
      [...STATUS_PARA_PREPARAR],
    ]);
    expect(tabelasConsultadas).toContain("marketplace_orders");
    expect(tabelasConsultadas).toContain("reviews");
  });

  it("PIX/cartao ainda nao pago nao vira 'esperando voce': a consulta leva o filtro de pagamento", async () => {
    // Onda F (F2b): o PIX gerado e ainda nao pago espera a CLIENTE, nao o
    // lojista. A lista do sino aplica a mesma regra do selo de Pedidos e do
    // "Pedidos para preparar" do Inicio.
    PIX_AGUARDANDO_NO_BANCO = [
      {
        id: "ped-pix",
        customer_name: "Joana",
        total: 120,
        created_at: "2026-08-24T11:00:00.000Z",
      },
    ];

    const { atual } = await montarSonda();

    expect(CHAMADAS_DE_OR).toContain(FILTRO_POSTGREST_PARA_PREPARAR);
    const titulosDePedido = atual()
      .avisos.filter((a) => a.tipo === "pedido")
      .map((a) => a.titulo);
    expect(titulosDePedido).toEqual(["Pedido de Maria esperando você"]);
    expect(titulosDePedido.join(" ")).not.toContain("Joana");
  });

  it("o cracha conta so os avisos que contam, e isso e diferente do total", async () => {
    const { atual } = await montarSonda();

    // 4 avisos na lista (pedido, pergunta, avaliacao, estoque) e 3 no
    // cracha: o de estoque fica de fora. Os dois numeros na mesma rodada,
    // diferentes de proposito — se `quantidadeNoCracha` virar
    // `avisos.length`, esta asserção cai.
    expect(atual().avisos).toHaveLength(4);
    expect(atual().quantidadeNoCracha).toBe(3);
    expect(atual().quantidadeNoCracha).toBe(
      atual().avisos.filter((a) => a.contaNoCracha).length,
    );
  });

  it("uma fonte que cai nao derruba as outras tres", async () => {
    RESPOSTA_AVALIACOES = {
      data: null,
      error: { message: "relation reviews indisponivel" },
    };

    const { atual } = await montarSonda();

    expect(atual().carregando).toBe(false);
    expect(atual().fontesComFalha).toEqual(["avaliacao"]);
    expect(new Set(atual().avisos.map((a) => a.tipo))).toEqual(
      new Set(["pedido", "pergunta", "estoque"]),
    );
  });

  it("com todas caindo, a tela fica vazia e honesta — e nao presa carregando", async () => {
    RESPOSTA_PEDIDOS = { data: null, error: { message: "caiu" } };
    RESPOSTA_PERGUNTAS = { data: null, error: { message: "caiu" } };
    RESPOSTA_AVALIACOES = { data: null, error: { message: "caiu" } };
    RESPOSTA_PRODUTOS = null;
    RESPOSTA_DEVOLUCOES = { data: null, error: { message: "caiu" } };
    RESPOSTA_DESISTENCIAS = { data: null, error: { message: "caiu" } };
    RESPOSTA_CANCELAMENTOS = { data: null, error: { message: "caiu" } };
    RESPOSTA_PRIVACIDADE = { data: null, count: null, error: { message: "x" } };
    RESPOSTA_PAGOS_DEPOIS = { data: null, error: { message: "caiu" } };

    const { atual } = await montarSonda();

    expect(atual().avisos).toEqual([]);
    expect(atual().quantidadeNoCracha).toBe(0);
    expect(atual().carregando).toBe(false);
    expect(new Set(atual().fontesComFalha)).toEqual(
      new Set([
        "pedido",
        "pergunta",
        "avaliacao",
        "estoque",
        "devolucao",
        "desistencia",
        "cancelamento",
        "privacidade",
        "pago_depois",
      ]),
    );
  });

  it("desistências acendem o sino sem ler itens ou dados de contato", async () => {
    RESPOSTA_DESISTENCIAS = { data: { total: 2, itens: [] }, error: null };
    const { supabase } = await import("@/lib/supabase");
    const { atual } = await montarSonda();
    expect(supabase.rpc).toHaveBeenCalledWith("admin_desistencias_listar", {
      p_ler_itens: false,
    });
    expect(atual().avisos.find((a) => a.tipo === "desistencia")).toMatchObject({
      titulo: "2 desistências por contato a conferir",
      contaNoCracha: true,
    });
    expect(atual().fontesComFalha).toEqual([]);
  });

  it("pedido de privacidade aberto vira aviso que conta no cracha", async () => {
    RESPOSTA_PRIVACIDADE = { data: null, count: 2, error: null };

    const { atual } = await montarSonda();

    const aviso = atual().avisos.find((a) => a.tipo === "privacidade");
    expect(aviso).toBeDefined();
    expect(aviso?.contaNoCracha).toBe(true);
    expect(aviso?.titulo).toContain("2");
    expect(tabelasConsultadas).toContain("pedidos_de_privacidade");
    expect(atual().fontesComFalha).toEqual([]);
  });

  it("a contagem de privacidade filtra exatamente os pedidos ABERTOS", async () => {
    await montarSonda();

    // O dible devolve `count` sem olhar o filtro: sem esta asserção, trocar
    // "aberto" por "atendido" deixaria o sino contando pedido já respondido.
    expect(FILTROS_DA_PRIVACIDADE).toEqual([["situacao", "aberto"]]);
  });

  it("a contagem de perguntas pede so as PENDENTES, e so o total (pagina de 1)", async () => {
    const { supabase } = await import("@/lib/supabase");

    await montarSonda();

    // O dible de `rpc` ignora os argumentos: com `p_filter: "all"` o sino
    // acenderia por toda pergunta ja respondida e nenhum caso caia.
    expect(supabase.rpc).toHaveBeenCalledWith("get_admin_questions_paged", {
      p_search: "",
      p_filter: "pending",
      p_page: 0,
      p_page_size: 1,
    });
  });

  it("sem pedido de privacidade aberto nao ha aviso, e a fonte nao falha", async () => {
    const { atual } = await montarSonda();

    expect(atual().avisos.map((a) => a.tipo)).not.toContain("privacidade");
    expect(atual().fontesComFalha).toEqual([]);
  });

  it("so a fonte de privacidade cai: as outras seguem e ela entra em fontesComFalha", async () => {
    RESPOSTA_PRIVACIDADE = { data: null, count: null, error: { message: "x" } };

    const { atual } = await montarSonda();

    expect(atual().fontesComFalha).toEqual(["privacidade"]);
    expect(new Set(atual().avisos.map((a) => a.tipo))).toEqual(
      new Set(["pedido", "pergunta", "avaliacao", "estoque"]),
    );
  });

  it("resposta sem numero na privacidade e falha da fonte, nunca 'zero pedido'", async () => {
    RESPOSTA_PRIVACIDADE = { data: null, count: null, error: null };

    const { atual } = await montarSonda();

    expect(atual().fontesComFalha).toEqual(["privacidade"]);
    expect(atual().avisos.map((a) => a.tipo)).not.toContain("privacidade");
  });

  it("devolucao solicitada vira aviso que conta no cracha e abre a tela de Devolucoes", async () => {
    RESPOSTA_DEVOLUCOES = {
      data: {
        total: 2,
        contagem: { solicitada: 2, aprovada: 5 },
        itens: [],
      },
      error: null,
    };

    const { atual } = await montarSonda();

    const aviso = atual().avisos.find((a) => a.tipo === "devolucao") as
      | (AvisoLido & { destino?: { view: string } })
      | undefined;
    expect(aviso?.titulo).toBe("2 devoluções esperando sua resposta");
    expect(aviso?.contaNoCracha).toBe(true);
    expect(aviso?.destino?.view).toBe("admin-devolucoes");
    // Aprovada nao acende o sino: a bola esta com o cliente.
    expect(atual().quantidadeNoCracha).toBe(4);
    expect(atual().fontesComFalha).toEqual([]);
  });

  it("forma inesperada da RPC de devolucoes e falha da fonte, nao 'zero'", async () => {
    RESPOSTA_DEVOLUCOES = { data: { total_count: 3 }, error: null };

    const { atual } = await montarSonda();

    expect(atual().fontesComFalha).toEqual(["devolucao"]);
    expect(atual().avisos.map((a) => a.tipo)).not.toContain("devolucao");
  });

  it("produto desativado nao vira aviso de estoque", async () => {
    RESPOSTA_PRODUTOS = {
      products: [
        produtoDeExemplo({ id: "prod-off", stock: 0, isActive: false }),
      ],
      total: 1,
    };

    const { atual } = await montarSonda();

    expect(atual().avisos.map((a) => a.tipo)).not.toContain("estoque");
    expect(atual().fontesComFalha).toEqual([]);
  });

  it("a rodada velha nao sobrescreve a nova, mesmo respondendo depois", async () => {
    // O `loadProducts` real ABORTA a consulta anterior quando uma nova comeca,
    // e devolve `null` para a abortada — que aqui significa "falha da fonte
    // estoque". Sem token de rodada, a rodada velha termina por ultimo, com a
    // falha, e apaga o resultado bom da rodada nova: a tela acende "nao
    // consegui conferir produtos" com a rede inteira saudavel.
    let responderPrimeira: (() => void) | null = null;
    const primeira = new Promise<null>((resolve) => {
      responderPrimeira = () => resolve(null);
    });
    loadProductsFalso.mockImplementationOnce(() => primeira);

    const { atual } = await montarSonda();

    // Rodada 2: responde na hora, com a lista boa.
    await act(async () => {
      atual().recarregar();
    });
    await act(async () => {});

    // Só agora a rodada 1 responde — velha, e com a falha.
    await act(async () => {
      responderPrimeira?.();
    });
    await act(async () => {});

    expect(atual().fontesComFalha).toEqual([]);
    expect(atual().avisos.map((a) => a.tipo)).toContain("estoque");
    expect(atual().carregando).toBe(false);
  });

  it("pede ao servidor SO os produtos ativos com estoque baixo (nao baixa o catalogo para filtrar no aparelho)", async () => {
    await montarSonda();

    expect(loadProductsFalso).toHaveBeenCalledWith(
      0,
      200,
      expect.objectContaining({ stock: "low", status: "active", silent: true }),
    );
  });

  it("loja com 250 produtos e um so acabando: sem falha de estoque, e o aviso aparece", async () => {
    // O servidor aplica o filtro: com `stock: "low"` o total e' o de produtos
    // acabando (1), mesmo com 250 no catalogo. Antes a tela baixava 200 e,
    // no 201o produto, passava a dizer "nao consegui conferir o estoque" para
    // sempre. O dible abaixo se comporta como o servidor.
    loadProductsFalso.mockImplementation(
      (_pagina: number, _tamanho: number, filtros?: { stock?: string }) =>
        Promise.resolve(
          filtros?.stock === "low"
            ? { products: [produtoDeExemplo()], total: 1 }
            : { products: [produtoDeExemplo()], total: 250 },
        ),
    );

    const { atual } = await montarSonda();

    expect(atual().fontesComFalha).toEqual([]);
    expect(atual().avisos.map((a) => a.tipo)).toContain("estoque");
  });

  // Servidor de mentira que pagina como a RPC `get_admin_products_paged`:
  // `total` produtos acabando, fatiados por (pagina, tamanho). Cada produto
  // tem estoque 0 e id proprio.
  function servidorComProdutosAcabando(total: number) {
    const todos = Array.from({ length: total }, (_, i) =>
      produtoDeExemplo({ id: `prod-${i}`, name: `Produto ${i}`, stock: 0 }),
    );
    loadProductsFalso.mockImplementation((pagina: number, tamanho: number) =>
      Promise.resolve({
        products: todos.slice(pagina * tamanho, (pagina + 1) * tamanho),
        total,
      }),
    );
  }

  it("mais de 200 produtos acabando: le todas as paginas e nenhum fica de fora", async () => {
    // Antes a tela lia so a pagina 0 (200) e, com 450 acabando, dizia "nao
    // consegui conferir produtos" para sempre, sem que atualizar mudasse nada.
    servidorComProdutosAcabando(450);

    const { atual } = await montarSonda();

    expect(loadProductsFalso.mock.calls.map((c) => c[0])).toEqual([0, 1, 2]);
    expect(loadProductsFalso.mock.calls.every((c) => c[1] === 200)).toBe(true);
    expect(atual().avisos.filter((a) => a.tipo === "estoque")).toHaveLength(
      450,
    );
    expect(atual().fontesComFalha).toEqual([]);
    expect(atual().listasCortadas).toEqual([]);
  });

  it("exatamente uma pagina cheia (200): nao pede pagina a mais", async () => {
    servidorComProdutosAcabando(200);

    const { atual } = await montarSonda();

    expect(loadProductsFalso).toHaveBeenCalledTimes(1);
    expect(atual().listasCortadas).toEqual([]);
  });

  it("exatamente 2.000 produtos lidos sem corte nao gera aviso de lista incompleta", async () => {
    servidorComProdutosAcabando(2000);

    const { atual } = await montarSonda();

    expect(loadProductsFalso).toHaveBeenCalledTimes(10);
    expect(atual().avisos.filter((a) => a.tipo === "estoque")).toHaveLength(
      2000,
    );
    expect(atual().listasCortadas).toEqual([]);
    expect(atual().fontesComFalha).toEqual([]);
  });

  it("acima do teto de seguranca (2.000): para ali e diz que a lista de estoque esta cortada, sem acusar falha", async () => {
    // Falha seria mentira (a rede esta boa) e atualizar nao resolve: o aviso
    // e de lista cortada, a tela manda o lojista para onde ver o resto.
    servidorComProdutosAcabando(5000);

    const { atual } = await montarSonda();

    expect(loadProductsFalso).toHaveBeenCalledTimes(10);
    expect(atual().avisos.filter((a) => a.tipo === "estoque")).toHaveLength(
      2000,
    );
    expect(atual().listasCortadas).toEqual(["estoque"]);
    expect(atual().fontesComFalha).toEqual([]);
  });

  it("uma pagina do meio que falha e falha da fonte de estoque, nao 'tudo em dia'", async () => {
    // `loadProducts` devolve `null` quando a consulta cai: com a pagina 1
    // ausente, o que ficou nao e a lista completa e a tela nao pode fingir.
    loadProductsFalso.mockImplementation((pagina: number) =>
      Promise.resolve(
        pagina === 0
          ? {
              products: Array.from({ length: 200 }, (_, i) =>
                produtoDeExemplo({ id: `prod-${i}`, stock: 0 }),
              ),
              total: 450,
            }
          : null,
      ),
    );

    const { atual } = await montarSonda();

    expect(atual().fontesComFalha).toEqual(["estoque"]);
    expect(atual().listasCortadas).toEqual([]);
  });

  it("pagina vazia antes de chegar ao total nao prende a tela num laco: vira falha de estoque", async () => {
    loadProductsFalso.mockImplementation((pagina: number) =>
      Promise.resolve({
        products: pagina === 0 ? [produtoDeExemplo({ stock: 0 })] : [],
        total: 450,
      }),
    );

    const { atual } = await montarSonda();

    expect(loadProductsFalso.mock.calls.length).toBeLessThanOrEqual(2);
    expect(atual().fontesComFalha).toEqual(["estoque"]);
  });

  it("produto repetido na fronteira de duas paginas nao fecha a conta com um faltando: segue ate o teto e avisa lista cortada", async () => {
    // Empate de data na fronteira: a pagina 1 repete o ultimo da pagina 0 e o
    // servidor "pula" um. 201 no total, 200 unicos lidos de verdade.
    loadProductsFalso.mockImplementation((pagina: number) =>
      Promise.resolve({
        products:
          pagina === 0
            ? Array.from({ length: 200 }, (_, i) =>
                produtoDeExemplo({ id: `prod-${i}`, stock: 0 }),
              )
            : [produtoDeExemplo({ id: "prod-199", stock: 0 })],
        total: 201,
      }),
    );

    const { atual } = await montarSonda();

    expect(atual().avisos.filter((a) => a.tipo === "estoque")).toHaveLength(
      200,
    );
    expect(atual().listasCortadas).toEqual(["estoque"]);
  });

  it("estoque completo nao acende lista cortada", async () => {
    const { atual } = await montarSonda();

    expect(atual().listasCortadas).toEqual([]);
  });

  it("avaliacoes sem resposta: pede as mais novas primeiro, com teto de 100 e a contagem exata", async () => {
    await montarSonda();

    const consulta = CONSULTAS_DE_AVALIACOES[0];
    expect(consulta).toContainEqual([
      "select",
      "id, product_id, rating, created_at, status",
      { count: "exact" },
    ]);
    expect(consulta).toContainEqual([
      "or",
      "merchant_reply.is.null,status.eq.pendente",
    ]);
    expect(consulta).toContainEqual([
      "order",
      "created_at",
      { ascending: false },
    ]);
    expect(consulta).toContainEqual(["limit", 100]);
  });

  it("avaliacao pendente (mesmo ja respondida) acende o sino com aviso de aprovacao", async () => {
    // O servidor devolve a pendente porque a consulta pede `status = pendente`
    // alem de "sem resposta"; o hook leva o `status` ate o titulo.
    RESPOSTA_AVALIACOES = {
      data: [
        { ...avaliacaoDeExemplo(), id: "av-pend", status: "pendente" },
        { ...avaliacaoDeExemplo(), id: "av-pub", status: "publicada" },
      ],
      error: null,
    };

    const { atual } = await montarSonda();

    const titulos = Object.fromEntries(
      atual()
        .avisos.filter((a) => a.tipo === "avaliacao")
        .map((a) => [a.id, a.titulo]),
    );
    expect(titulos).toEqual({
      "avaliacao:av-pend": "Avaliação de 2 estrelas aguardando aprovação",
      "avaliacao:av-pub": "Avaliação de 2 estrelas sem resposta",
    });
    expect(atual().quantidadeNoCracha).toBeGreaterThanOrEqual(2);
  });

  it("exatamente 100 avaliacoes com total 100 nao gera aviso de avaliacoes ocultas", async () => {
    RESPOSTA_AVALIACOES = {
      data: Array.from({ length: 100 }, (_, i) => ({
        ...avaliacaoDeExemplo(),
        id: `av-${i}`,
        product_id: `prod-${i}`,
      })),
      count: 100,
      error: null,
    };

    const { atual } = await montarSonda();

    expect(atual().avisos.filter((a) => a.tipo === "avaliacao")).toHaveLength(
      100,
    );
    expect(atual().listasCortadas).toEqual([]);
    expect(atual().fontesComFalha).toEqual([]);
  });

  it("mais de 100 avaliacoes sem resposta: mostra as 100 e avisa que a lista esta cortada", async () => {
    // O sino conta TODAS (130); a lista traz as 100 mais novas. Sem o aviso o
    // lojista via o sino dizer 130 e a tela listar 100, sem explicacao.
    RESPOSTA_AVALIACOES = {
      data: Array.from({ length: 100 }, (_, i) => ({
        ...avaliacaoDeExemplo(),
        id: `av-${i}`,
        product_id: `prod-${i}`,
      })),
      count: 130,
      error: null,
    };

    const { atual } = await montarSonda();

    expect(atual().avisos.filter((a) => a.tipo === "avaliacao")).toHaveLength(
      100,
    );
    expect(atual().listasCortadas).toEqual(["avaliacao"]);
    expect(atual().fontesComFalha).toEqual([]);
    // Os 100 ids de produto cabem inteiros na consulta de nomes.
    const consultaDeNomes = CHAMADAS_DE_IN.find(([coluna]) => coluna === "id");
    expect(consultaDeNomes?.[1]).toHaveLength(100);
  });

  it("avaliacoes: contagem igual ao que veio, ou ausente, nao e lista cortada", async () => {
    RESPOSTA_AVALIACOES = {
      data: [avaliacaoDeExemplo()],
      count: 1,
      error: null,
    };
    const primeira = await montarSonda();
    expect(primeira.atual().listasCortadas).toEqual([]);

    // Sem `count` na resposta nao ha como afirmar corte: nao se inventa aviso.
    RESPOSTA_AVALIACOES = { data: [avaliacaoDeExemplo()], error: null };
    const segunda = await montarSonda();
    expect(segunda.atual().listasCortadas).toEqual([]);
  });

  it("o nome do produto avaliado vem do id da avaliacao, mesmo fora da lista de estoque", async () => {
    RESPOSTA_AVALIACOES = {
      data: [{ ...avaliacaoDeExemplo(), product_id: "prod-201" }],
      error: null,
    };
    RESPOSTA_NOMES = {
      data: [{ id: "prod-201", nome: "Anel de prata" }],
      error: null,
    };

    const { atual } = await montarSonda();

    expect(CHAMADAS_DE_IN).toContainEqual(["id", ["prod-201"]]);
    const aviso = atual().avisos.find((a) => a.tipo === "avaliacao");
    expect(aviso?.detalhe).toBe("Anel de prata");
    expect(atual().fontesComFalha).toEqual([]);
  });

  it("nome nao encontrado ou consulta do nome que cai: a avaliacao aparece com o rotulo generico, sem falha", async () => {
    RESPOSTA_NOMES = { data: null, error: { message: "fora do ar" } };

    const { atual } = await montarSonda();

    const aviso = atual().avisos.find((a) => a.tipo === "avaliacao");
    expect(aviso?.detalhe).toBe("Produto");
    expect(atual().fontesComFalha).toEqual([]);
  });

  it("sem avaliacao sem resposta, nao consulta nome nenhum", async () => {
    RESPOSTA_AVALIACOES = { data: [], error: null };

    await montarSonda();

    expect(tabelasConsultadas).not.toContain("vw_produtos_admin");
  });

  it("estoqueMinimo zero e escolha legitima, nao ausencia de limiar", async () => {
    // `?? null` e nao `|| null`: zero quer dizer "nunca me avise por este
    // produto". Com `||`, o zero viraria `null` na fronteira do hook, o
    // limiar padrao (5) entraria no lugar e o produto com 3 em estoque
    // geraria um aviso que o lojista desligou de proposito.
    RESPOSTA_PRODUTOS = {
      products: [produtoDeExemplo({ stock: 3, estoqueMinimo: 0 })],
      total: 1,
    };

    const { atual } = await montarSonda();

    expect(atual().avisos.map((a) => a.tipo)).not.toContain("estoque");
    expect(atual().fontesComFalha).toEqual([]);
  });

  it("recarregar dispara as consultas de novo", async () => {
    const { atual } = await montarSonda();

    const antes = tabelasConsultadas.length;
    const chamadasDeProdutoAntes = loadProductsFalso.mock.calls.length;

    await act(async () => {
      atual().recarregar();
    });
    await act(async () => {});

    expect(tabelasConsultadas.length).toBeGreaterThan(antes);
    expect(loadProductsFalso.mock.calls.length).toBeGreaterThan(
      chamadasDeProdutoAntes,
    );
  });
});

// O lojista fica sabendo quando o CLIENTE cancela (14/10/2026): a sexta fonte.
describe("useAvisosDoLojista — cancelamento do cliente", () => {
  const CLIENTE = "c1111111-1111-4111-8111-111111111111";
  const ADMIN = "a1111111-1111-4111-8111-111111111111";
  const PEDIDO = "3f2a1b8c-4d5e-4f60-9a7b-1c2d3e4f5a6b";

  function linhaDoHistorico(extra: Record<string, unknown> = {}) {
    return {
      id: "h1",
      order_id: PEDIDO,
      old_status: "pending",
      created_by: CLIENTE,
      created_at: "2026-10-14T11:57:00.000Z",
      marketplace_orders: {
        id: PEDIDO,
        user_id: CLIENTE,
        customer_name: "Maria Silva",
        total: 149.9,
        payment_status: "pago",
        status: "cancelled",
        cancelled_after_shipping: false,
      },
      ...extra,
    };
  }

  it("cliente cancelou pedido pago: o sino ganha o item, que abre AQUELE pedido e nao conta no cracha", async () => {
    RESPOSTA_CANCELAMENTOS = { data: [linhaDoHistorico()], error: null };
    RESPOSTA_PERFIS = {
      data: [{ id: CLIENTE, role: "customer" }],
      error: null,
    };

    const { atual } = await montarSonda();

    const aviso = atual().avisos.find((a) => a.tipo === "cancelamento") as
      | (AvisoLido & { destino?: { view: string; id?: string } })
      | undefined;
    expect(aviso?.titulo).toBe("Maria Silva cancelou o pedido #4F5A6B");
    expect(aviso?.destino).toEqual({ view: "admin-orders", id: PEDIDO });
    expect(aviso?.contaNoCracha).toBe(false);
    expect(atual().fontesComFalha).toEqual([]);
    // O cracha segue sendo so o que conta: pedido, pergunta, avaliacao.
    expect(atual().quantidadeNoCracha).toBe(3);
  });

  it("cliente cancelou pedido a pagar na entrega (sem pagamento online): o sino avisa 'Nao precisa separar nem enviar', sem consulta extra", async () => {
    RESPOSTA_CANCELAMENTOS = {
      data: [
        linhaDoHistorico({
          marketplace_orders: {
            id: PEDIDO,
            user_id: CLIENTE,
            customer_name: "Maria Silva",
            total: 149.9,
            payment_status: null,
            status: "cancelled",
            cancelled_after_shipping: false,
          },
        }),
      ],
      error: null,
    };
    RESPOSTA_PERFIS = {
      data: [{ id: CLIENTE, role: "customer" }],
      error: null,
    };

    const { atual } = await montarSonda();

    const aviso = atual().avisos.find((a) => a.tipo === "cancelamento") as
      | (AvisoLido & { detalhe?: string })
      | undefined;
    expect(aviso?.titulo).toBe("Pedido #4F5A6B cancelado pela cliente");
    expect(aviso?.detalhe).toBe("Não precisa separar nem enviar.");
    expect(atual().fontesComFalha).toEqual([]);
    // A mesma leitura do historico serve aos dois ramos: nada de tabela nova.
    expect(
      tabelasConsultadas.filter((t) => t === "marketplace_order_history"),
    ).toHaveLength(1);
  });

  it("a consulta le SO cancelamentos das ultimas 36 h (24 h do sino + 12 h de folga do relogio), com autor, e os papeis dos autores", async () => {
    RESPOSTA_CANCELAMENTOS = { data: [linhaDoHistorico()], error: null };
    RESPOSTA_PERFIS = {
      data: [{ id: CLIENTE, role: "customer" }],
      error: null,
    };
    const antes = Date.now();

    await montarSonda();

    expect(FILTROS_DO_HISTORICO).toContainEqual([
      "eq",
      "new_status",
      "cancelled",
    ]);
    expect(FILTROS_DO_HISTORICO).toContainEqual([
      "not",
      "created_by",
      "is",
      null,
    ]);
    const gte = FILTROS_DO_HISTORICO.find((f) => f[0] === "gte");
    expect(gte?.[1]).toBe("created_at");
    const desde = Date.parse(String(gte?.[2]));
    // 36 h antes de "agora" (janela de 24 h + 12 h de relogio adiantado da
    // lojista), com folga de alguns segundos de relogio de teste.
    expect(Math.abs(antes - 36 * 3600 * 1000 - desde)).toBeLessThan(10_000);
    expect(tabelasConsultadas).toContain("profiles");
  });

  it("ADMIN cancelando nao vira item (o papel vem de profiles)", async () => {
    RESPOSTA_CANCELAMENTOS = {
      data: [linhaDoHistorico({ created_by: ADMIN })],
      error: null,
    };
    RESPOSTA_PERFIS = { data: [{ id: ADMIN, role: "admin" }], error: null };

    const { atual } = await montarSonda();

    expect(atual().avisos.map((a) => a.tipo)).not.toContain("cancelamento");
    expect(atual().fontesComFalha).toEqual([]);
  });

  it("papeis ilegiveis: a fonte cai (falha honesta) e NINGUEM entra sem saber quem e admin", async () => {
    RESPOSTA_CANCELAMENTOS = { data: [linhaDoHistorico()], error: null };
    RESPOSTA_PERFIS = { data: null, error: { message: "profiles caiu" } };

    const { atual } = await montarSonda();

    expect(atual().fontesComFalha).toEqual(["cancelamento"]);
    expect(atual().avisos.map((a) => a.tipo)).not.toContain("cancelamento");
  });

  it("historico fora do ar: so a fonte de cancelamento cai, as outras seguem", async () => {
    RESPOSTA_CANCELAMENTOS = { data: null, error: { message: "caiu" } };

    const { atual } = await montarSonda();

    expect(atual().fontesComFalha).toEqual(["cancelamento"]);
    expect(new Set(atual().avisos.map((a) => a.tipo))).toEqual(
      new Set(["pedido", "pergunta", "avaliacao", "estoque"]),
    );
  });

  it("sem cancelamento nenhum a loja nao consulta os papeis", async () => {
    await montarSonda();

    expect(tabelasConsultadas).not.toContain("profiles");
  });
});

describe("useAvisosDoLojista — pedido entregue sem recebimento marcado", () => {
  const PEDIDO = "3f2a1b8c-4d5e-4f60-9a7b-1c2d3e4f5a6b";

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-17T15:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function entregueSemRecebimento(extra: Record<string, unknown> = {}) {
    return {
      id: PEDIDO,
      customer_name: "Maria Silva",
      total: 90,
      updated_at: "2026-10-12T15:00:00.000Z",
      ...extra,
    };
  }

  function consultaDeRecebimentos() {
    return CONSULTAS_DE_PEDIDOS.find((calls) =>
      calls.some((c) => c[0] === "eq" && c[2] === "delivered"),
    );
  }

  it("entregue, pago na entrega, sem recebimento: o sino ganha o item, abre AQUELE pedido e CONTA no cracha", async () => {
    RESPOSTA_RECEBIMENTOS = { data: [entregueSemRecebimento()], error: null };

    const { atual } = await montarSonda();

    const aviso = atual().avisos.find((a) => a.tipo === "recebimento") as
      | (AvisoLido & { destino?: { view: string; id?: string } })
      | undefined;
    expect(aviso?.titulo).toBe(
      "Pedido #4F5A6B de Maria Silva finalizado: você já recebeu o pagamento?",
    );
    expect(aviso?.destino).toEqual({ view: "admin-orders", id: PEDIDO });
    expect(aviso?.contaNoCracha).toBe(true);
    expect(atual().fontesComFalha).toEqual([]);
    // Pedido, pergunta, avaliacao e este: 4 no cracha (estoque fica de fora).
    expect(atual().quantidadeNoCracha).toBe(4);
  });

  it("só tira da lista o pedido cujo total zerou com a conta batendo", async () => {
    RESPOSTA_RECEBIMENTOS = {
      data: [
        entregueSemRecebimento({ id: "pago-na-entrega" }),
        entregueSemRecebimento({
          id: "brinde",
          total: 0,
          subtotal: 90,
          discount: 90,
          shipping: 0,
        }),
        entregueSemRecebimento({
          id: "conta-incompleta",
          total: 0,
          subtotal: 90,
          discount: null,
          shipping: null,
        }),
      ],
      count: 3,
      error: null,
    };

    const { atual } = await montarSonda();

    expect(
      atual()
        .avisos.filter((a) => a.tipo === "recebimento")
        .map((a) => a.id),
    ).toEqual(["recebimento:pago-na-entrega", "recebimento:conta-incompleta"]);
    expect(atual().listasCortadas).not.toContain("recebimento");
  });

  it("a consulta le SO entregue, nao-online, pagamento em branco, dos ultimos 365 dias (sem configuracao), no maximo 100", async () => {
    await montarSonda();

    const calls = consultaDeRecebimentos();
    expect(calls).toBeDefined();
    // Entregue.
    expect(calls).toContainEqual(["eq", "status", "delivered"]);
    // Nao pago pelo site (a mesma definicao de `podeRegistrarPagamento`).
    expect(calls).toContainEqual(["or", FILTRO_POSTGREST_PAGAMENTO_NA_ENTREGA]);
    // Pagamento em branco.
    expect(calls).toContainEqual(["is", "payment_status", null]);
    // Janela de 365 dias (a configuracao nao chegou: o teto do banco), pela
    // data da entrega.
    const gte = calls?.find((c) => c[0] === "gte");
    expect(gte?.[1]).toBe("updated_at");
    expect(gte?.[2]).toBe(inicioDaJanelaDeRecebimento(Date.now(), 365));
    // Teto de 100.
    expect(calls).toContainEqual(["limit", 100]);
  });

  it("o filtro de 'nao e online' e o do arquivo compartilhado, e a janela padrao e de 90 dias", () => {
    expect(FILTRO_POSTGREST_PAGAMENTO_NA_ENTREGA).toBe(
      "payment_method.is.null,payment_method.neq.online",
    );
    expect(JANELA_DE_RECEBIMENTO_DIAS).toBe(90);
    expect(TETO_DE_RECEBIMENTOS).toBe(100);
  });

  /** O corte da consulta de recebimentos, para um prazo em dias. */
  function corteDe(dias: number): string {
    return inicioDaJanelaDeRecebimento(Date.now(), dias);
  }
  const corteDaConsulta = () =>
    consultaDeRecebimentos()?.find((c) => c[0] === "gte")?.[2];

  it.each([
    ["30 (o minimo do banco)", 30],
    ["180", 180],
  ])("a janela segue o prazo de vicio da loja: %s dias", async (_n, vicio) => {
    RESPOSTA_POLITICA = { data: { prazo_vicio_dias: vicio }, error: null };

    const { atual } = await montarSonda();

    expect(tabelasConsultadas).toContain("politica_devolucao");
    expect(corteDaConsulta()).toBe(corteDe(vicio));
    // O teto e o resto da consulta nao mudam.
    expect(consultaDeRecebimentos()).toContainEqual(["limit", 100]);
    // Ler a configuracao nao e uma fonte de aviso: nada de "falha".
    expect(atual().fontesComFalha).toEqual([]);
  });

  it.each([
    [
      "a leitura da configuracao devolve erro",
      { data: null, error: { message: "caiu" } },
      false,
    ],
    ["a configuracao nao existe", { data: null, error: null }, false],
    [
      "a leitura da configuracao lanca (rede)",
      { data: null, error: null },
      true,
    ],
  ])(
    "%s: a janela cai em 365 dias e o aviso aparece",
    async (_n, resposta, lanca) => {
      RESPOSTA_POLITICA = resposta;
      POLITICA_LANCA = lanca;
      RESPOSTA_RECEBIMENTOS = { data: [entregueSemRecebimento()], error: null };

      const { atual } = await montarSonda();

      expect(corteDaConsulta()).toBe(corteDe(365));
      expect(atual().avisos.map((a) => a.tipo)).toContain("recebimento");
      expect(atual().fontesComFalha).toEqual([]);
    },
  );

  it("leitura que falha marca a fonte como falha, nao vira lista vazia, e as outras seguem", async () => {
    RESPOSTA_RECEBIMENTOS = { data: null, error: { message: "caiu" } };

    const { atual } = await montarSonda();

    expect(atual().fontesComFalha).toEqual(["recebimento"]);
    expect(atual().avisos.map((a) => a.tipo)).not.toContain("recebimento");
    expect(new Set(atual().avisos.map((a) => a.tipo))).toEqual(
      new Set(["pedido", "pergunta", "avaliacao", "estoque"]),
    );
  });

  it("sem pedido nesse estado, nenhum aviso de recebimento", async () => {
    const { atual } = await montarSonda();

    expect(atual().avisos.map((a) => a.tipo)).not.toContain("recebimento");
    expect(atual().fontesComFalha).toEqual([]);
  });
});

describe("useAvisosDoLojista — tela aberta acompanha o que chega depois", () => {
  // A tela de Notificações fica aberta no balcão: o sino da barra já relê as
  // contagens ao voltar o foco e quando a lojista muda o prazo de devolução, e
  // a lista tem de fazer o mesmo — senão o sino acende e a lista diz "Tudo em
  // dia". Sem canal em tempo real: só a releitura simples.
  const estadoOriginal = Object.getOwnPropertyDescriptor(
    document,
    "visibilityState",
  );

  function fingirVisibilidade(estado: "visible" | "hidden") {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => estado,
    });
  }

  afterEach(() => {
    if (estadoOriginal) {
      Object.defineProperty(document, "visibilityState", estadoOriginal);
    } else {
      Reflect.deleteProperty(document, "visibilityState");
    }
  });

  async function chegouPedidoDepoisDeAbrir() {
    RESPOSTA_PEDIDOS = { data: [], error: null };
    RESPOSTA_PERGUNTAS = { data: { total_count: 0 }, error: null };
    RESPOSTA_AVALIACOES = { data: [], error: null };
    RESPOSTA_PRODUTOS = { products: [], total: 0 };
    const sonda = await montarSonda();
    expect(sonda.atual().avisos).toEqual([]);
    RESPOSTA_PEDIDOS = { data: [pedidoDeExemplo()], error: null };
    return sonda;
  }

  it("ao voltar o foco para a tela, relê e mostra o pedido que chegou", async () => {
    const { atual } = await chegouPedidoDepoisDeAbrir();
    fingirVisibilidade("visible");

    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await act(async () => {});

    expect(atual().avisos.map((a) => a.tipo)).toEqual(["pedido"]);
  });

  it("quando a lojista muda o prazo de devolução (admin:recontar-avisos), relê", async () => {
    const { atual } = await chegouPedidoDepoisDeAbrir();

    await act(async () => {
      window.dispatchEvent(new Event("admin:recontar-avisos"));
    });
    await act(async () => {});

    expect(atual().avisos.map((a) => a.tipo)).toEqual(["pedido"]);
  });

  it("com a tela escondida não consulta nada", async () => {
    const { atual } = await chegouPedidoDepoisDeAbrir();
    const consultasAntes = tabelasConsultadas.length;
    fingirVisibilidade("hidden");

    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await act(async () => {});

    expect(tabelasConsultadas.length).toBe(consultasAntes);
    expect(atual().avisos).toEqual([]);
  });

  it("desmontada, a tela para de ouvir", async () => {
    await chegouPedidoDepoisDeAbrir();
    for (const raiz of raizes.splice(0)) {
      act(() => {
        raiz.unmount();
      });
    }
    const consultasAntes = tabelasConsultadas.length;
    fingirVisibilidade("visible");

    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("admin:recontar-avisos"));
    });

    expect(tabelasConsultadas.length).toBe(consultasAntes);
  });
});

describe("useAvisosDoLojista — o aviso de cancelamento ja resolvido (08/11/2026)", () => {
  const CLIENTE = "c1111111-1111-4111-8111-111111111111";
  const PEDIDO = "3f2a1b8c-4d5e-4f60-9a7b-1c2d3e4f5a6b";

  function linhaDeRetirada(pedido: Record<string, unknown> = {}) {
    return {
      id: "h1",
      order_id: PEDIDO,
      old_status: "shipping",
      created_by: CLIENTE,
      created_at: "2026-11-08T09:00:00.000Z",
      marketplace_orders: {
        id: PEDIDO,
        user_id: CLIENTE,
        customer_name: "Maria Silva",
        total: 149.9,
        payment_status: "pago",
        status: "cancelled",
        cancelled_after_shipping: true,
        pickup_address: "Rua da Loja, 10",
        ...pedido,
      },
    };
  }

  beforeEach(() => {
    RESPOSTA_PERFIS = {
      data: [{ id: CLIENTE, role: "customer" }],
      error: null,
    };
  });

  it("a consulta do historico pede junto o retorno do produto (mesma leitura, sem tabela nova)", async () => {
    RESPOSTA_CANCELAMENTOS = { data: [linhaDeRetirada()], error: null };

    await montarSonda();

    const select = FILTROS_DO_HISTORICO.find((f) => f[0] === "select");
    expect(String(select?.[1])).toContain("returned_to_seller_at");
  });

  it("retirada pronta cancelada, produto ja marcado como voltou: a lista nao traz o aviso", async () => {
    RESPOSTA_CANCELAMENTOS = {
      data: [
        linhaDeRetirada({ returned_to_seller_at: "2026-11-08T10:00:00.000Z" }),
      ],
      error: null,
    };

    const { atual } = await montarSonda();

    expect(atual().avisos.map((a) => a.tipo)).not.toContain("cancelamento");
    expect(atual().fontesComFalha).toEqual([]);
  });

  it("controle: o produto ainda nao voltou, o aviso continua", async () => {
    RESPOSTA_CANCELAMENTOS = { data: [linhaDeRetirada()], error: null };

    const { atual } = await montarSonda();

    expect(atual().avisos.map((a) => a.tipo)).toContain("cancelamento");
  });
});

// 24/11/2026: com mais de 100 cancelamentos em 24 h (clientes + admin), a leitura
// do historico trazia so os 100 mais novos e cortava o resto em silencio. O
// cancelamento mais antigo de um pedido PAGO (dinheiro a devolver) sumia do sino
// e nada dizia que a lista estava cortada. Mesmo mecanismo das outras fontes:
// `count: "exact"` + `listasCortadas`.
describe("useAvisosDoLojista — mais cancelamentos em 24 h do que o teto (24/11/2026)", () => {
  const CLIENTE = "c1111111-1111-4111-8111-111111111111";
  const ADMIN = "a1111111-1111-4111-8111-111111111111";

  function cancelamentos(quantidade: number, autor = CLIENTE) {
    return Array.from({ length: quantidade }, (_, i) => {
      const pedido = `3f2a1b8c-4d5e-4f60-9a7b-${String(i).padStart(12, "0")}`;
      return {
        id: `h${i}`,
        order_id: pedido,
        old_status: "pending",
        created_by: autor,
        created_at: "2026-11-24T11:00:00.000Z",
        marketplace_orders: {
          id: pedido,
          user_id: CLIENTE,
          customer_name: "Maria Silva",
          total: 149.9,
          payment_status: "pago",
          status: "cancelled",
          cancelled_after_shipping: false,
        },
      };
    });
  }

  beforeEach(() => {
    RESPOSTA_PERFIS = {
      data: [
        { id: CLIENTE, role: "customer" },
        { id: ADMIN, role: "admin" },
      ],
      error: null,
    };
  });

  it("a consulta do historico pede a contagem exata (sem ela o corte e invisivel)", async () => {
    RESPOSTA_CANCELAMENTOS = { data: cancelamentos(1), count: 1, error: null };

    await montarSonda();

    const select = FILTROS_DO_HISTORICO.find((f) => f[0] === "select");
    expect(select?.[2]).toEqual({ count: "exact" });
  });

  it("100 cancelamentos lidos de 130: o aviso mostra os 100 e a lista fica marcada como cortada, sem acusar falha", async () => {
    RESPOSTA_CANCELAMENTOS = {
      data: cancelamentos(100),
      count: 130,
      error: null,
    };

    const { atual } = await montarSonda();

    expect(
      atual().avisos.filter((a) => a.tipo === "cancelamento"),
    ).toHaveLength(100);
    expect(atual().listasCortadas).toEqual(["cancelamento"]);
    expect(atual().fontesComFalha).toEqual([]);
  });

  it("o caso que doi: os 100 mais novos sao do ADMIN, nenhum vira aviso, e a tela AINDA assim avisa que ha cancelamento fora da leitura", async () => {
    RESPOSTA_CANCELAMENTOS = {
      data: cancelamentos(100, ADMIN),
      count: 101,
      error: null,
    };

    const { atual } = await montarSonda();

    expect(atual().avisos.map((a) => a.tipo)).not.toContain("cancelamento");
    expect(atual().listasCortadas).toEqual(["cancelamento"]);
  });

  it("contagem igual ao que veio nao e lista cortada", async () => {
    RESPOSTA_CANCELAMENTOS = {
      data: cancelamentos(100),
      count: 100,
      error: null,
    };

    const { atual } = await montarSonda();

    expect(atual().listasCortadas).toEqual([]);
  });

  it("sem contagem na resposta: lista cheia (100) e tratada como cortada, lista curta nao", async () => {
    // Dinheiro a devolver: na duvida o aviso aparece. Falso alarme custa uma
    // linha na tela; omissao custa um reembolso que ninguem viu.
    RESPOSTA_CANCELAMENTOS = { data: cancelamentos(100), error: null };
    const cheia = await montarSonda();
    expect(cheia.atual().listasCortadas).toEqual(["cancelamento"]);

    RESPOSTA_CANCELAMENTOS = { data: cancelamentos(3), error: null };
    const curta = await montarSonda();
    expect(curta.atual().listasCortadas).toEqual([]);
  });

  it("historico vazio: nem consulta papeis, nem marca corte", async () => {
    RESPOSTA_CANCELAMENTOS = { data: [], count: 0, error: null };

    const { atual } = await montarSonda();

    expect(atual().listasCortadas).toEqual([]);
    expect(tabelasConsultadas).not.toContain("profiles");
  });

  it("papeis ilegiveis com lista cortada: so a falha aparece (a leitura nao ficou completa de qualquer forma)", async () => {
    RESPOSTA_CANCELAMENTOS = {
      data: cancelamentos(100),
      count: 130,
      error: null,
    };
    RESPOSTA_PERFIS = { data: null, error: { message: "profiles caiu" } };

    const { atual } = await montarSonda();

    expect(atual().fontesComFalha).toEqual(["cancelamento"]);
    expect(atual().listasCortadas).toEqual([]);
  });
});

describe("useAvisosDoLojista — mais pagamentos por marcar do que o teto (08/11/2026)", () => {
  function cemRecebimentos(quantidade = TETO_DE_RECEBIMENTOS) {
    return Array.from({ length: quantidade }, (_, i) => ({
      id: `ped-${String(i).padStart(4, "0")}`,
      customer_name: "Maria",
      total: 50,
      updated_at: "2026-10-12T15:00:00.000Z",
    }));
  }

  it("a consulta pede a contagem exata, para saber se cortou", async () => {
    await montarSonda();

    const calls = CONSULTAS_DE_PEDIDOS.find((c) =>
      c.some((x) => x[0] === "eq" && x[2] === "delivered"),
    );
    const select = calls?.find((c) => c[0] === "select");
    expect(select?.[2]).toEqual({ count: "exact" });
  });

  it("130 por marcar e so 100 na lista: a lista fica marcada como cortada (a tela diz a verdade)", async () => {
    RESPOSTA_RECEBIMENTOS = {
      data: cemRecebimentos(130),
      count: 130,
      error: null,
    };

    const { atual } = await montarSonda();

    expect(atual().avisos.filter((a) => a.tipo === "recebimento")).toHaveLength(
      100,
    );
    expect(atual().listasCortadas).toContain("recebimento");
    // Cortar nao e falha: o botao de tentar de novo nao serve.
    expect(atual().fontesComFalha).toEqual([]);
  });

  it("um brinde não ocupa vaga nem faz a lista parecer cortada", async () => {
    RESPOSTA_RECEBIMENTOS = {
      data: [
        {
          id: "brinde",
          total: 0,
          subtotal: 50,
          discount: 50,
          shipping: 0,
          updated_at: "2026-10-12T15:00:00.000Z",
        },
        ...cemRecebimentos(),
      ],
      count: 101,
      error: null,
    };

    const { atual } = await montarSonda();
    const ids = atual()
      .avisos.filter((a) => a.tipo === "recebimento")
      .map((a) => a.id);
    expect(ids).toHaveLength(100);
    expect(ids).toContain("recebimento:ped-0099");
    expect(ids).not.toContain("recebimento:brinde");
    expect(atual().listasCortadas).not.toContain("recebimento");
  });

  it("controle: exatamente 100 por marcar nao e corte", async () => {
    RESPOSTA_RECEBIMENTOS = {
      data: cemRecebimentos(),
      count: 100,
      error: null,
    };

    const { atual } = await montarSonda();

    expect(atual().listasCortadas).not.toContain("recebimento");
  });

  it("controle: resposta sem numero de contagem nao inventa corte", async () => {
    RESPOSTA_RECEBIMENTOS = { data: cemRecebimentos(), error: null };

    const { atual } = await montarSonda();

    expect(atual().listasCortadas).not.toContain("recebimento");
  });
});

describe("useAvisosDoLojista — a lista acompanha o sino (08/11/2026)", () => {
  it("quando o sino muda de numero (admin:sino-mudou), a lista relê e mostra o que chegou", async () => {
    RESPOSTA_PEDIDOS = { data: [], error: null };
    RESPOSTA_PERGUNTAS = { data: { total_count: 0 }, error: null };
    RESPOSTA_AVALIACOES = { data: [], error: null };
    RESPOSTA_PRODUTOS = { products: [], total: 0 };
    const { atual } = await montarSonda();
    expect(atual().avisos).toEqual([]);
    RESPOSTA_PEDIDOS = { data: [pedidoDeExemplo()], error: null };

    await act(async () => {
      window.dispatchEvent(new Event("admin:sino-mudou"));
    });
    await act(async () => {});

    expect(atual().avisos.map((a) => a.tipo)).toEqual(["pedido"]);
  });

  it("desmontada, a lista para de ouvir o sino", async () => {
    await montarSonda();
    for (const raiz of raizes.splice(0)) {
      act(() => {
        raiz.unmount();
      });
    }
    const consultasAntes = tabelasConsultadas.length;

    await act(async () => {
      window.dispatchEvent(new Event("admin:sino-mudou"));
    });

    expect(tabelasConsultadas.length).toBe(consultasAntes);
  });
});

// 26/11/2026: a consulta dos pedidos "esperando voce" nao tinha teto, ordem nem
// contagem. O servidor corta sozinho em 1.000, em ordem qualquer: numa Black
// Friday com mais de 1.000 pedidos a preparar, o MAIS ANTIGO (o que mais urge)
// podia ficar de fora, e a tela nao dizia que havia mais. Mesmo mecanismo das
// outras fontes: teto, ordem, `count: "exact"` e `listasCortadas`.
describe("useAvisosDoLojista — mais pedidos esperando do que o teto (26/11/2026)", () => {
  function pedidos(quantidade: number) {
    return Array.from({ length: quantidade }, (_, i) => ({
      ...pedidoDeExemplo(),
      id: `ped-${i}`,
    }));
  }

  function consultaDosPedidosPendentes() {
    return CONSULTAS_DE_PEDIDOS.find((calls) =>
      calls.some((c) => c[0] === "in" && c[1] === "status"),
    );
  }

  it("pede os 100 MAIS ANTIGOS primeiro, com a contagem exata", async () => {
    await montarSonda();

    const consulta = consultaDosPedidosPendentes();
    expect(consulta).toContainEqual([
      "select",
      "id, customer_name, total, created_at, user_id, payment_method, status, payment_status, gateway_payment_id",
      { count: "exact" },
    ]);
    expect(consulta).toContainEqual([
      "order",
      "created_at",
      { ascending: true },
    ]);
    expect(consulta).toContainEqual(["limit", 100]);
  });

  it("100 pedidos lidos de 1.500: mostra os 100 e marca a lista como cortada, sem acusar falha", async () => {
    RESPOSTA_PEDIDOS = { data: pedidos(100), count: 1500, error: null };

    const { atual } = await montarSonda();

    expect(atual().avisos.filter((a) => a.tipo === "pedido")).toHaveLength(100);
    expect(atual().listasCortadas).toEqual(["pedido"]);
    expect(atual().fontesComFalha).toEqual([]);
  });

  it("controle: contagem igual ao que veio nao e lista cortada", async () => {
    RESPOSTA_PEDIDOS = { data: pedidos(100), count: 100, error: null };

    const { atual } = await montarSonda();

    expect(atual().listasCortadas).toEqual([]);
  });

  it("sem contagem na resposta: lista cheia (100) e tratada como cortada, lista curta nao", async () => {
    RESPOSTA_PEDIDOS = { data: pedidos(100), error: null };
    const cheia = await montarSonda();
    expect(cheia.atual().listasCortadas).toEqual(["pedido"]);

    RESPOSTA_PEDIDOS = { data: pedidos(99), error: null };
    const curta = await montarSonda();
    expect(curta.atual().listasCortadas).toEqual([]);
  });

  it("pedidos fora do ar: a fonte falha e nao vira lista cortada", async () => {
    RESPOSTA_PEDIDOS = { data: null, error: { message: "caiu" } };

    const { atual } = await montarSonda();

    expect(atual().fontesComFalha).toContain("pedido");
    expect(atual().listasCortadas).toEqual([]);
  });
});

describe("o prazo de aceite sai das colunas que o hook realmente lê", () => {
  const DE_CONTA = {
    id: "ped-conta",
    customer_name: "Maria",
    total: 90,
    created_at: "2026-12-15T13:00:00+00:00",
    user_id: "u-1",
    payment_method: "cash",
    status: "pending",
    payment_status: null,
    gateway_payment_id: null,
  };

  async function detalheDoPedido(sobre: Record<string, unknown>) {
    PROJETAR_PEDIDOS = true;
    RESPOSTA_PEDIDOS = { data: [{ ...DE_CONTA, ...sobre }], error: null };
    const { atual } = await montarSonda();
    return atual().avisos.find((aviso) => aviso.id === "pedido:ped-conta")!
      .detalhe;
  }

  it("controle: conta sem pagamento e sem cobrança ganha o prazo", async () => {
    expect(await detalheDoPedido({})).toContain(
      "aceite até terça-feira, 22/12, 10h",
    );
  });

  it("recebimento já marcado (payment_status) não recebe 'aceite até'", async () => {
    expect(
      await detalheDoPedido({ payment_status: "recebido_na_entrega" }),
    ).not.toContain("aceite até");
    expect(
      await detalheDoPedido({
        user_id: null,
        payment_status: "recebido_na_entrega",
      }),
    ).not.toContain("aceite até");
  });

  it("cobrança vinculada (gateway_payment_id) não recebe 'aceite até'", async () => {
    expect(
      await detalheDoPedido({ gateway_payment_id: "cobranca-ficticia" }),
    ).not.toContain("aceite até");
  });
});
