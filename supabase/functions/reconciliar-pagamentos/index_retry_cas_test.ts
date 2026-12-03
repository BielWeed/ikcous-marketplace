/**
 * Blindagem de corrida (CAS) no retry de estornos `em_processamento` e no
 * incremento de erro de `concluir_estorno` em `reconciliar-pagamentos/index.ts`.
 *
 * O que cada prova fecha (sem `[]` plantado — o dublê de banco TEM ESTADO e
 * aplica os filtros que a produção passa):
 *
 *  1. CORRIDA `tentativas` 2 -> 3 + pré-voo indeterminado: outro executor
 *     (`estornar-pagamento`) subiu `tentativas` antes do UPDATE de retry. Sem
 *     `.eq("tentativas", tentativasAtuais).select()`, o cron sobrescreve 3->3,
 *     executa `executarEstorno` em paralelo e `desfazerTentativaSemEnvio`
 *     reverte a tentativa real do outro executor de 3 para 2.
 *  2. CORRIDA `tentativas` 2 -> 3 (com POST pronto): sem CAS, o cron envia POST
 *     em paralelo ao outro executor e chama `autorizar_post_do_estorno` /
 *     `concluir_estorno`.
 *  3. CORRIDA `tentativas` 2 -> 5 (teto alcançado — pré-voo indeterminado e
 *     POST pronto): sem CAS, o cron regride `tentativas` de 5 para 3, furando o
 *     teto de 5 tentativas.
 *  4. CORRIDA `em_processamento` -> `concluido`: sem `.select()` + guarda de
 *     0 linhas, o UPDATE afeta 0 linhas silenciosamente e o cron executa
 *     `executarEstorno` sobre linha já encerrada.
 *  5. CONTRAPROVA: quando ninguém mexeu na linha, o retry vence o CAS, sobe
 *     `tentativas` de 2 para 3 e executa normalmente.
 *  6. CORRIDA em `gravarDesfechoDoEstorno` (erro de `concluir_estorno`): sem
 *     `.eq("tentativas", tentativasAtuais)`, outro executor que já levou a
 *     linha a 5 tem `tentativas` regredido para 3; contraprova sobe 2 -> 3.
 *  7. BORDA: erro de banco no UPDATE do CAS lança, conta em `falhos: 1` e não
 *     executa `executarEstorno`.
 *
 * Handler e executor REAIS; só banco e HTTP são dublês (sem rede, sem banco).
 * Dados e segredos fictícios.
 */
import { assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { handler } from "./index.ts";

type Linha = Record<string, unknown>;
type Resultado = { data: Linha[] | null; error: unknown };
type Rota = { metodo: string; trecho: string; status: number; corpo: unknown };

const SEGREDO = "segredo-ficticio-retry-cas";
Deno.env.set("RECONCILIACAO_SECRET", SEGREDO);
Deno.env.set("MP_ACCESS_TOKEN", "token-ficticio-retry-cas");

const AGORA = Date.now();
const CINCO_MIN = 5 * 60 * 1000;
const UM_DIA = 24 * 60 * 60 * 1000;

const PAGAMENTO_SEM_ACUMULADO = { id: 123456789, status: "approved" };
const PAGAMENTO_SEM_REEMBOLSO = {
  id: 123456789,
  status: "approved",
  transaction_amount_refunded: 0,
  refunds: [],
};
const PAGAMENTO_JA_ESTORNADO = {
  id: 123456789,
  status: "approved",
  transaction_amount_refunded: 50,
  refunds: [{ id: 7001, status: "approved", amount: 50 }],
};

function comparavel(linha: Linha, coluna: string): string | number {
  const valor = Reflect.get(linha, coluna);
  return typeof valor === "number" || typeof valor === "string" ? valor : "";
}

/** Consulta com estado real: filtra, ordena e grava só nas linhas que casam. */
function consulta(
  linhas: Linha[],
  aoExecutar: (selecionadas: Linha[]) => void = () => {},
  valores?: Linha,
  erroForcado?: unknown,
) {
  let selecionadas = [...linhas];
  let colunas = "*";
  let limite = Infinity;
  const criterios: Array<{ coluna: string; ascendente: boolean }> = [];
  const executar = (): Resultado => {
    if (erroForcado) {
      return { data: null, error: erroForcado };
    }
    selecionadas.sort((a, b) => {
      for (const { coluna, ascendente } of criterios) {
        const va = comparavel(a, coluna);
        const vb = comparavel(b, coluna);
        if (va < vb) return ascendente ? -1 : 1;
        if (va > vb) return ascendente ? 1 : -1;
      }
      return 0;
    });
    const lote = selecionadas.slice(0, limite);
    aoExecutar(lote);
    if (valores) {
      for (const linha of lote) Object.assign(linha, valores);
    }
    const nomes = colunas.split(",").map((nome) => nome.trim());
    return {
      data: lote.map((linha) =>
        colunas === "*"
          ? { ...linha }
          : Object.fromEntries(
              Object.entries(linha).filter(([nome]) => nomes.includes(nome)),
            ),
      ),
      error: null,
    };
  };
  const q = {
    select(novasColunas = "*") {
      colunas = novasColunas;
      return q;
    },
    eq(coluna: string, valor: unknown) {
      selecionadas = selecionadas.filter(
        (linha) => Reflect.get(linha, coluna) === valor,
      );
      return q;
    },
    in(coluna: string, valoresAceitos: unknown[]) {
      selecionadas = selecionadas.filter((linha) =>
        valoresAceitos.includes(Reflect.get(linha, coluna)),
      );
      return q;
    },
    neq(coluna: string, valor: unknown) {
      selecionadas = selecionadas.filter(
        (linha) => Reflect.get(linha, coluna) !== valor,
      );
      return q;
    },
    is(coluna: string, valor: unknown) {
      selecionadas = selecionadas.filter(
        (linha) => Reflect.get(linha, coluna) === valor,
      );
      return q;
    },
    lt(coluna: string, limiteExclusivo: string) {
      selecionadas = selecionadas.filter(
        (linha) => comparavel(linha, coluna) < limiteExclusivo,
      );
      return q;
    },
    gte(coluna: string, minimo: string) {
      selecionadas = selecionadas.filter(
        (linha) => comparavel(linha, coluna) >= minimo,
      );
      return q;
    },
    not(coluna: string, operador: string, valor: unknown) {
      assertEquals(operador, "is");
      return q.neq(coluna, valor);
    },
    order(coluna: string, opcoes?: { ascending?: boolean }) {
      criterios.push({ coluna, ascendente: opcoes?.ascending ?? true });
      return q;
    },
    limit(n: number) {
      limite = n;
      return q;
    },
    maybeSingle() {
      const resultado = executar();
      if (resultado.error) {
        return Promise.resolve({ data: null, error: resultado.error });
      }
      return Promise.resolve({
        data: resultado.data?.[0] ?? null,
        error: null,
      });
    },
    then(
      resolver: (resultado: Resultado) => unknown,
      rejeitar?: (erro: unknown) => unknown,
    ) {
      return Promise.resolve().then(executar).then(resolver, rejeitar);
    },
  };
  return q;
}

function linhaEmProcessamento(extras: Linha = {}): Linha {
  return {
    id: "rf1",
    order_id: "pedido-rf1",
    amount: 50,
    status: "em_processamento",
    solicitado_por: "cliente-ficticio",
    tentativas: 2,
    mp_refund_id: null,
    post_autorizado_em: null,
    criada_sob_autorizacao: true,
    updated_at: new Date(AGORA - CINCO_MIN).toISOString(),
    created_at: new Date(AGORA - 60 * 60 * 1000).toISOString(),
    ...extras,
  };
}

function pedidoDe(linha: Linha, extras: Linha = {}): Linha {
  return {
    id: String(linha.order_id),
    gateway_payment_id: "123456789",
    total: 100,
    valor_estornado: 0,
    payment_status: "pago",
    paid_at: new Date(AGORA - UM_DIA).toISOString(),
    status: "cancelled",
    ...extras,
  };
}

const getClassico = (corpo: unknown): Rota => ({
  metodo: "GET",
  trecho: "/v1/payments/123456789",
  status: 200,
  corpo,
});

const postClassico = (status: number, corpo: unknown): Rota => ({
  metodo: "POST",
  trecho: "/v1/payments/123456789/refunds",
  status,
  corpo,
});

interface Cenario {
  linha: Linha;
  rotas: Rota[];
  /**
   * Simula mutação concorrente real na linha no instante em que o 1º GET
   * (`confirmarPorConsulta`) termina — janela entre a leitura da fila e o
   * UPDATE de retry (ou a RPC `concluir_estorno`).
   */
  aoPrimeiroGet?: (linha: Linha) => void;
  /** Faz `concluir_estorno` falhar e opcionalmente simula corrida antes de `:232`. */
  erroConcluirEstorno?: {
    erro: unknown;
    antesDoErro?: (linha: Linha) => void;
  };
  /** Erro de banco forçado no UPDATE que tenta incrementar `tentativas`. */
  erroNoUpdateDeTentativas?: unknown;
}

async function rodar(cenario: Cenario) {
  const linhas = [{ ...cenario.linha }];
  const pedidos = [pedidoDe(cenario.linha)];
  const atualizacoesAplicadas: Array<{ id: string; valores: Linha }> = [];
  const autorizacoes: string[] = [];
  const conclusoes: Linha[] = [];
  const diagnosticos: string[] = [];
  const chamadasMp: Array<{
    url: string;
    metodo: string;
    chave: string | null;
  }> = [];
  let primeiroGetExecutado = false;

  const supabase = {
    from(tabela: string) {
      if (tabela === "order_refunds") {
        return {
          select: (colunas: string) => consulta(linhas).select(colunas),
          update: (valores: Linha) => {
            const deveFalhar =
              cenario.erroNoUpdateDeTentativas !== undefined &&
              "tentativas" in valores;
            return consulta(
              linhas,
              (lote) =>
                lote.forEach((linha) =>
                  atualizacoesAplicadas.push({
                    id: String(linha.id),
                    valores: { ...valores },
                  }),
                ),
              valores,
              deveFalhar ? cenario.erroNoUpdateDeTentativas : undefined,
            );
          },
        };
      }
      if (tabela === "marketplace_orders") return consulta(pedidos);
      if (
        tabela === "app_settings" ||
        tabela === "marketplace_order_history"
      ) {
        return consulta([]);
      }
      throw new Error(`Tabela inesperada: ${tabela}`);
    },
    rpc(nome: string, args: Linha = {}) {
      if (nome === "pagamentos_a_reconciliar") {
        return Promise.resolve({ data: [], error: null });
      }
      if (nome === "autorizar_post_do_estorno") {
        autorizacoes.push(String(args.p_refund_id));
        const linha = linhas.find((item) => item.id === args.p_refund_id);
        return Promise.resolve({
          data: {
            decisao: "autorizado",
            pedido: pedidos.find((pedido) => pedido.id === linha?.order_id),
          },
          error: null,
        });
      }
      if (nome === "concluir_estorno") {
        conclusoes.push({ ...args });
        if (cenario.erroConcluirEstorno) {
          cenario.erroConcluirEstorno.antesDoErro?.(linhas[0]);
          return Promise.resolve({
            data: null,
            error: cenario.erroConcluirEstorno.erro,
          });
        }
        const linha = linhas.find((item) => item.id === args.p_refund_id);
        if (linha) {
          Object.assign(linha, {
            status: "concluido",
            mp_refund_id: args.p_mp_refund_id,
          });
        }
        return Promise.resolve({ data: { payment_status: "pago" }, error: null });
      }
      if (nome === "registrar_diagnostico_do_estorno") {
        diagnosticos.push(String(args.p_refund_id));
        return Promise.resolve({
          data: { transitorios: 0, post_incerto: false },
          error: null,
        });
      }
      throw new Error(`RPC inesperada: ${nome}`);
    },
  };

  const fetchImpl: typeof fetch = (entrada, init) => {
    const url = entrada instanceof Request ? entrada.url : String(entrada);
    const metodo = (init?.method ?? "GET").toUpperCase();
    chamadasMp.push({
      url,
      metodo,
      chave: new Headers(init?.headers).get("X-Idempotency-Key"),
    });
    if (metodo === "GET" && !primeiroGetExecutado) {
      primeiroGetExecutado = true;
      cenario.aoPrimeiroGet?.(linhas[0]);
    }
    const rota = cenario.rotas.find(
      (r) => r.metodo === metodo && url.includes(r.trecho),
    );
    return Promise.resolve(
      new Response(JSON.stringify(rota?.corpo ?? {}), {
        status: rota?.status ?? 500,
      }),
    );
  };

  const consoleOriginal = {
    log: console.log,
    warn: console.warn,
    error: console.error,
  };
  console.log = () => {};
  console.warn = () => {};
  console.error = () => {};
  let resposta: Response;
  try {
    resposta = await handler(
      new Request("http://localhost/reconciliar-pagamentos", {
        method: "POST",
        headers: { "x-reconciliacao-secret": SEGREDO },
      }),
      {
        supabase: supabase as unknown as NonNullable<
          Parameters<typeof handler>[1]
        >["supabase"],
        fetchImpl,
      },
    );
  } finally {
    console.log = consoleOriginal.log;
    console.warn = consoleOriginal.warn;
    console.error = consoleOriginal.error;
  }

  assertEquals(resposta.status, 200);
  return {
    corpo: await resposta.json(),
    linhaFinal: linhas[0],
    atualizacoesAplicadas,
    autorizacoes,
    conclusoes,
    diagnosticos,
    chamadasMp,
  };
}

// ── 1. Corrida tentativas 2 -> 3 + pré-voo indeterminado ──────────────────

Deno.test("CAS retry (corrida 2 -> 3 + pré-voo indeterminado): preserva tentativas=3 (não desfaz para 2), adiados=1, 0 POST, 0 autorizar, 0 concluir, só updated_at", async () => {
  const r = await rodar({
    linha: linhaEmProcessamento({ tentativas: 2 }),
    rotas: [
      getClassico(PAGAMENTO_SEM_ACUMULADO),
      postClassico(201, { id: 999, status: "approved", amount: 50 }),
    ],
    aoPrimeiroGet: (linha) => {
      // estornar-pagamento pegou a linha e subiu tentativas de 2 -> 3
      linha.tentativas = 3;
    },
  });

  assertEquals(r.corpo.estornos, {
    vistos: 1,
    concluidos: 0,
    adiados: 1,
    falhos: 0,
  });
  assertEquals(
    r.linhaFinal.tentativas,
    3,
    "tentativas preservado em 3 (desfazerTentativaSemEnvio não pode reverter para 2)",
  );
  assertEquals(r.linhaFinal.status, "em_processamento");
  assertEquals(
    r.chamadasMp.map((c) => c.metodo),
    ["GET"],
    "apenas o GET de confirmarPorConsulta; 0 pré-voo e 0 POST",
  );
  assertEquals(r.autorizacoes, [], "0 autorizar_post_do_estorno");
  assertEquals(r.conclusoes, [], "0 concluir_estorno");
  assertEquals(r.diagnosticos, [], "0 registrar_diagnostico_do_estorno");
  assertEquals(
    r.atualizacoesAplicadas.map((a) => Object.keys(a.valores)),
    [["updated_at"]],
    "nenhuma escrita em tentativas/status/ultimo_erro — apenas updated_at do finally",
  );
});

Deno.test("CAS retry (corrida 2 -> 3 com POST liberado): não executa em paralelo, preserva tentativas=3, 0 POST, 0 autorizar, 0 concluir", async () => {
  const r = await rodar({
    linha: linhaEmProcessamento({ tentativas: 2 }),
    rotas: [
      getClassico(PAGAMENTO_SEM_REEMBOLSO),
      postClassico(201, { id: 999, status: "approved", amount: 50 }),
    ],
    aoPrimeiroGet: (linha) => {
      linha.tentativas = 3;
    },
  });

  assertEquals(r.corpo.estornos, {
    vistos: 1,
    concluidos: 0,
    adiados: 1,
    falhos: 0,
  });
  assertEquals(r.linhaFinal.tentativas, 3);
  assertEquals(r.linhaFinal.status, "em_processamento");
  assertEquals(r.chamadasMp.map((c) => c.metodo), ["GET"]);
  assertEquals(r.autorizacoes, []);
  assertEquals(r.conclusoes, []);
  assertEquals(
    r.atualizacoesAplicadas.map((a) => Object.keys(a.valores)),
    [["updated_at"]],
  );
});

// ── 2. Corrida tentativas 2 -> 5 (teto alcançado) ─────────────────────────

for (const [rotulo, corpoGet] of [
  ["pré-voo indeterminado", PAGAMENTO_SEM_ACUMULADO],
  ["POST liberado", PAGAMENTO_SEM_REEMBOLSO],
] as const) {
  Deno.test(`CAS retry (corrida 2 -> 5, ${rotulo}): preserva tentativas=5 (não regride para 3 nem fura o teto), adiados=1, 0 POST, 0 autorizar, 0 concluir, só updated_at`, async () => {
    const r = await rodar({
      linha: linhaEmProcessamento({ tentativas: 2 }),
      rotas: [
        getClassico(corpoGet),
        postClassico(201, { id: 999, status: "approved", amount: 50 }),
      ],
      aoPrimeiroGet: (linha) => {
        // outro executor alcançou o teto de 5 tentativas antes de :1925
        linha.tentativas = 5;
      },
    });

    assertEquals(r.corpo.estornos, {
      vistos: 1,
      concluidos: 0,
      adiados: 1,
      falhos: 0,
    });
    assertEquals(
      r.linhaFinal.tentativas,
      5,
      "tentativas preservado em 5 (nunca regride para 3 ou 2)",
    );
    assertEquals(r.linhaFinal.status, "em_processamento");
    assertEquals(r.chamadasMp.map((c) => c.metodo), ["GET"]);
    assertEquals(r.autorizacoes, []);
    assertEquals(r.conclusoes, []);
    assertEquals(r.diagnosticos, []);
    assertEquals(
      r.atualizacoesAplicadas.map((a) => Object.keys(a.valores)),
      [["updated_at"]],
    );
  });
}

// ── 3. Corrida em_processamento -> concluido antes de :1925 ───────────────

Deno.test("CAS retry (corrida status vira concluido antes de :1925): 0 executarEstorno, 0 POST, 0 autorizar, 0 concluir, nenhuma escrita aplicada", async () => {
  const r = await rodar({
    linha: linhaEmProcessamento({ tentativas: 2 }),
    rotas: [
      getClassico(PAGAMENTO_SEM_REEMBOLSO),
      postClassico(201, { id: 999, status: "approved", amount: 50 }),
    ],
    aoPrimeiroGet: (linha) => {
      linha.status = "concluido";
      linha.mp_refund_id = "REF-CONCORRENTE";
    },
  });

  assertEquals(r.corpo.estornos, {
    vistos: 1,
    concluidos: 0,
    adiados: 1,
    falhos: 0,
  });
  assertEquals(r.linhaFinal.status, "concluido");
  assertEquals(r.linhaFinal.tentativas, 2);
  assertEquals(r.linhaFinal.mp_refund_id, "REF-CONCORRENTE");
  assertEquals(
    r.chamadasMp.map((c) => c.metodo),
    ["GET"],
    "apenas o GET inicial; 0 executarEstorno (nem pré-voo, nem POST)",
  );
  assertEquals(r.autorizacoes, []);
  assertEquals(r.conclusoes, []);
  assertEquals(r.diagnosticos, []);
  assertEquals(
    r.atualizacoesAplicadas,
    [],
    "linha já concluída não recebe nenhuma escrita (nem updated_at do finally)",
  );
});

// ── 4. Contraprova: ninguém mexeu na linha ────────────────────────────────

Deno.test("CAS retry (contraprova, sem concorrência): vence CAS, sobe tentativas 2 -> 3 e executa estorno normalmente", async () => {
  const r = await rodar({
    linha: linhaEmProcessamento({ tentativas: 2 }),
    rotas: [
      getClassico(PAGAMENTO_SEM_REEMBOLSO),
      postClassico(201, { id: 888, status: "approved", amount: 50 }),
    ],
  });

  assertEquals(r.corpo.estornos, {
    vistos: 1,
    concluidos: 1,
    adiados: 0,
    falhos: 0,
  });
  assertEquals(r.linhaFinal.tentativas, 3);
  assertEquals(r.linhaFinal.status, "concluido");
  assertEquals(r.linhaFinal.mp_refund_id, "888");
  assertEquals(
    r.chamadasMp.map((c) => [c.metodo, c.chave]),
    [
      ["GET", null],
      ["GET", null],
      ["POST", "rf1"],
    ],
  );
  assertEquals(r.autorizacoes, ["rf1"]);
  assertEquals(r.conclusoes.map((c) => c.p_refund_id), ["rf1"]);
  assertEquals(
    r.atualizacoesAplicadas.some((a) => a.valores.tentativas === 3),
    true,
  );
});

// ── 5. Corrida em gravarDesfechoDoEstorno (erro de concluir_estorno) ──────

Deno.test("CAS gravarDesfechoDoEstorno (erro em concluir_estorno + corrida 2 -> 5): preserva tentativas=5 e não regride para 3", async () => {
  const r = await rodar({
    linha: linhaEmProcessamento({ tentativas: 2 }),
    rotas: [getClassico(PAGAMENTO_JA_ESTORNADO)],
    erroConcluirEstorno: {
      erro: { message: "conexão com o banco perdida" },
      antesDoErro: (linha) => {
        // outro executor levou tentativas até o teto antes do UPDATE :232
        linha.tentativas = 5;
      },
    },
  });

  assertEquals(r.corpo.estornos, {
    vistos: 1,
    concluidos: 0,
    adiados: 1,
    falhos: 0,
  });
  assertEquals(r.conclusoes.length, 1);
  assertEquals(
    r.linhaFinal.tentativas,
    5,
    "CAS em gravarDesfechoDoEstorno impede regressão 5 -> 3",
  );
  assertEquals(r.linhaFinal.status, "em_processamento");
  assertEquals(
    r.atualizacoesAplicadas.map((a) => Object.keys(a.valores)),
    [["updated_at"]],
  );
});

Deno.test("CAS gravarDesfechoDoEstorno (contraprova, erro em concluir_estorno sem corrida): sobe tentativas 2 -> 3 e grava ultimo_erro", async () => {
  const r = await rodar({
    linha: linhaEmProcessamento({ tentativas: 2 }),
    rotas: [getClassico(PAGAMENTO_JA_ESTORNADO)],
    erroConcluirEstorno: {
      erro: { message: "conexão com o banco perdida" },
    },
  });

  assertEquals(r.corpo.estornos, {
    vistos: 1,
    concluidos: 0,
    adiados: 1,
    falhos: 0,
  });
  assertEquals(r.linhaFinal.tentativas, 3);
  assertEquals(r.linhaFinal.status, "em_processamento");
  assertEquals(typeof r.linhaFinal.ultimo_erro, "string");
});

// ── 6. Borda: erro de banco no UPDATE do CAS ──────────────────────────────

Deno.test("CAS retry (borda: erro de banco no UPDATE de tentativas): falha a linha (falhos=1), 0 POST, 0 autorizar, 0 concluir", async () => {
  const r = await rodar({
    linha: linhaEmProcessamento({ tentativas: 2 }),
    rotas: [
      getClassico(PAGAMENTO_SEM_REEMBOLSO),
      postClassico(201, { id: 999, status: "approved", amount: 50 }),
    ],
    erroNoUpdateDeTentativas: { message: "timeout no banco" },
  });

  assertEquals(r.corpo.estornos, {
    vistos: 1,
    concluidos: 0,
    adiados: 0,
    falhos: 1,
  });
  assertEquals(r.linhaFinal.tentativas, 2);
  assertEquals(r.chamadasMp.map((c) => c.metodo), ["GET"]);
  assertEquals(r.autorizacoes, []);
  assertEquals(r.conclusoes, []);
});
