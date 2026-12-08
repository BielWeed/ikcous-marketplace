// @ts-nocheck
import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  devolverReserva,
  enviarComprovantePedido,
  lerEmailDaConta,
  variacoesDosItens,
} from "./comprovante.ts";

const UUID_PEDIDO = "11111111-1111-4111-8111-111111111111";
const REMETENTE = {
  origem: "ambiente" as const,
  usuario: "loja@exemplo.com",
  senha: "senha-ficticia",
  motivo: "sem_registro" as const,
  reserva: null,
};

function criarAtrasos() {
  const timers: ReturnType<typeof setTimeout>[] = [];
  const atrasar = <T>(ms: number, valor: T): Promise<T> =>
    new Promise<T>((resolve) => {
      const t = setTimeout(() => resolve(valor), ms);
      timers.push(t);
    });
  const limpar = () => {
    for (const t of timers) clearTimeout(t);
    timers.length = 0;
  };
  return { atrasar, limpar };
}

function pedidoPadrao(extra: Record<string, unknown> = {}) {
  return {
    id: UUID_PEDIDO,
    user_id: "u1",
    customer_name: "Maria",
    customer_data: { email: "maria@exemplo.com" },
    subtotal: 100,
    shipping: 10,
    shipping_cost: 10,
    discount: 0,
    total: 110,
    total_amount: 110,
    payment_method: "entrega",
    metodo_online: null,
    payment_status: null,
    address_id: "addr-1",
    canal: "online",
    status: "pending",
    parcelas: null,
    ...extra,
  };
}

function criarBancoComprovante(opcoes: {
  atrasoEm?: string;
  atrasoMs?: number;
  erroEm?: Record<string, unknown>;
  reservaResultado?: boolean;
  pedido?: Record<string, unknown>;
  itens?: Array<Record<string, unknown>>;
}) {
  const atrasos = criarAtrasos();
  const ms = opcoes.atrasoMs ?? 150;
  let leiturasOrders = 0;
  const chamadasRpc: string[] = [];

  const responder = <T>(chave: string, resultado: T): Promise<T> => {
    if (opcoes.atrasoEm === chave) return atrasos.atrasar(ms, resultado);
    return Promise.resolve(resultado);
  };

  const supabase = {
    auth: {
      admin: {
        getUserById: () =>
          responder("getUserById", {
            data: { user: { email: "conta@exemplo.com" } },
            error: null,
          }),
      },
    },
    rpc: (nome: string) => {
      chamadasRpc.push(nome);
      if (nome === "liberar_email_de_confirmacao") {
        return responder("liberar", {
          data: null,
          error: opcoes.erroEm?.liberar ?? null,
        });
      }
      return responder("reserva", {
        data: opcoes.erroEm?.reserva ? null : (opcoes.reservaResultado ?? true),
        error: opcoes.erroEm?.reserva ?? null,
      });
    },
    from: (tabela: string) => {
      let colunas = "";
      const builder: any = {
        select: (c: string) => {
          colunas = c;
          return builder;
        },
        eq: () => builder,
        in: () => builder,
        limit: () => builder,
        maybeSingle: () => {
          if (tabela === "marketplace_orders") {
            leiturasOrders++;
            if (colunas === "confirmation_email_sent_at") {
              return responder("marca", {
                data: { confirmation_email_sent_at: "2026-12-01T00:00:00Z" },
                error: opcoes.erroEm?.marca ?? null,
              });
            }
            if (leiturasOrders === 1) {
              return responder("pedido", {
                data: opcoes.erroEm?.pedido ? null : (opcoes.pedido ?? pedidoPadrao()),
                error: opcoes.erroEm?.pedido ?? null,
              });
            }
            return responder("pedidoAtual", {
              data: opcoes.erroEm?.pedidoAtual
                ? null
                : { status: "pending", payment_status: null, payment_method: "entrega" },
              error: opcoes.erroEm?.pedidoAtual ?? null,
            });
          }
          if (tabela === "user_addresses") {
            return responder("endereco", {
              data: opcoes.erroEm?.endereco ? null : { street: "Rua A", number: "10", city: "SP" },
              error: opcoes.erroEm?.endereco ?? null,
            });
          }
          if (tabela === "store_config") {
            return responder("config", {
              data: { store_name: "Loja Teste" },
              error: null,
            });
          }
          return Promise.resolve({ data: null, error: null });
        },
        then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => {
          if (tabela === "marketplace_order_items") {
            return responder("itens", {
              data: opcoes.erroEm?.itens
                ? null
                : (opcoes.itens ?? [{ product_name: "Camisa", quantity: 1, price: 100, variant_id: "v1" }]),
              error: opcoes.erroEm?.itens ?? null,
            }).then(resolve, reject);
          }
          if (tabela === "product_variants") {
            return responder("variacoes", {
              data: [{ id: "v1", name: "Tamanho", value: "M" }],
              error: null,
            }).then(resolve, reject);
          }
          return Promise.resolve({ data: [], error: null }).then(resolve, reject);
        },
      };
      return builder;
    },
  };

  return { supabase, chamadasRpc, limpar: atrasos.limpar };
}

Deno.test("lerEmailDaConta: auth.admin.getUserById travado estoura comTempoLimite com log 'tempo_esgotado' e sanitiza erro cru", async () => {
  const atrasos = criarAtrasos();
  let tentativas = 0;
  const logs: string[] = [];
  const originalError = console.error;
  console.error = (...args: unknown[]) => {
    logs.push(args.map((a) => String(a)).join(" "));
  };
  const supabaseTimeout = {
    auth: {
      admin: {
        getUserById: () => {
          tentativas++;
          return atrasos.atrasar(150, { data: { user: { email: "lento@exemplo.com" } }, error: null });
        },
      },
    },
  };
  const supabaseErroCru = {
    auth: {
      admin: {
        getUserById: () =>
          Promise.resolve({
            data: { user: null },
            error: {
              code: "APP_USR-segredo-cru-nao-pode-vazar",
              message: "cliente@exemplo.com erro cru",
            },
          }),
      },
    },
  };
  try {
    const res = await lerEmailDaConta(supabaseTimeout as never, "u1", "comprovante", 25);
    assertEquals(res, { falhou: true });
    assertEquals(tentativas, 2);
    assert(
      logs.some((l) => l.includes("tempo_esgotado")),
      `esperava tempo_esgotado no log de lerEmailDaConta: ${logs.join(" | ")}`,
    );

    const resCru = await lerEmailDaConta(supabaseErroCru as never, "u1", "comprovante", 25);
    assertEquals(resCru, { falhou: true });
    const texto = logs.join("\n");
    assertEquals(texto.includes("APP_USR-segredo-cru-nao-pode-vazar"), false, `vazou code cru: ${texto}`);
    assertEquals(texto.includes("cliente@exemplo.com"), false, `vazou email: ${texto}`);
    assert(texto.includes("erro_inesperado"), `esperava erro_inesperado no log sanitizado: ${texto}`);
  } finally {
    console.error = originalError;
    atrasos.limpar();
  }
});

Deno.test("devolverReserva: RPC travada estoura comTempoLimite sem travar e sanitiza erro sem vazar dados", async () => {
  const atrasos = criarAtrasos();
  let tentativas = 0;
  const logs: string[] = [];
  const originalError = console.error;
  console.error = (...args: unknown[]) => {
    logs.push(args.map((a) => (typeof a === "object" ? JSON.stringify(a) : String(a))).join(" "));
  };
  const supabaseTimeout = {
    rpc: () => {
      tentativas++;
      return atrasos.atrasar(150, { error: null });
    },
  };
  const supabaseErroBruto = {
    rpc: () =>
      Promise.resolve({
        error: { code: "40001", message: "segredo-devolver-reserva cliente@exemplo.com" },
      }),
  };
  try {
    await devolverReserva(supabaseTimeout as never, UUID_PEDIDO, "comprovante", 25);
    assertEquals(tentativas, 2);

    await devolverReserva(supabaseErroBruto as never, UUID_PEDIDO, "comprovante", 25);
    const texto = logs.join("\n");
    assert(texto.includes("40001"), `esperava code seguro no log: ${texto}`);
    assertEquals(texto.includes("segredo-devolver-reserva"), false, `vazou message bruto: ${texto}`);
    assertEquals(texto.includes("cliente@exemplo.com"), false, `vazou email: ${texto}`);
  } finally {
    console.error = originalError;
    atrasos.limpar();
  }
});

Deno.test("comprovante: leitura do pedido (:645) travada -> envio_falhou sem reservar; erro sanitiza erroPedido.message", async () => {
  const bTimeout = criarBancoComprovante({ atrasoEm: "pedido" });
  const bErro = criarBancoComprovante({
    erroEm: { pedido: { code: "XX000", message: "dados-brutos-do-pedido maria@exemplo.com" } },
  });
  const logs: string[] = [];
  const originalError = console.error;
  console.error = (...args: unknown[]) => {
    logs.push(args.map((a) => String(a)).join(" "));
  };
  try {
    const rTimeout = await enviarComprovantePedido({
      supabase: bTimeout.supabase as never,
      orderId: UUID_PEDIDO,
      deps: { resolverRemetente: () => Promise.resolve(REMETENTE), enviarEmail: () => Promise.resolve(), tempoLimiteBancoMs: 25 },
    });
    assertEquals(rTimeout, { ok: false, motivo: "envio_falhou" });
    assertEquals(bTimeout.chamadasRpc, []);

    const rErro = await enviarComprovantePedido({
      supabase: bErro.supabase as never,
      orderId: UUID_PEDIDO,
      deps: { resolverRemetente: () => Promise.resolve(REMETENTE), enviarEmail: () => Promise.resolve(), tempoLimiteBancoMs: 50 },
    });
    assertEquals(rErro, { ok: false, motivo: "envio_falhou" });
    const texto = logs.join("\n");
    assert(texto.includes("XX000"), `esperava code seguro: ${texto}`);
    assertEquals(texto.includes("dados-brutos-do-pedido"), false, `vazou erroPedido.message: ${texto}`);
    assertEquals(texto.includes("maria@exemplo.com"), false, `vazou email: ${texto}`);
  } finally {
    console.error = originalError;
    bTimeout.limpar();
    bErro.limpar();
  }
});

Deno.test("comprovante: reserva (:703) travada -> envio_falhou; erro sanitiza erroReserva.message", async () => {
  const bTimeout = criarBancoComprovante({ atrasoEm: "reserva" });
  const bErro = criarBancoComprovante({
    erroEm: { reserva: { code: "55P03", message: "detalhe-bruto-reserva segredo-db" } },
  });
  const logs: string[] = [];
  const originalError = console.error;
  console.error = (...args: unknown[]) => {
    logs.push(args.map((a) => String(a)).join(" "));
  };
  try {
    const rTimeout = await enviarComprovantePedido({
      supabase: bTimeout.supabase as never,
      orderId: UUID_PEDIDO,
      deps: { resolverRemetente: () => Promise.resolve(REMETENTE), enviarEmail: () => Promise.resolve(), tempoLimiteBancoMs: 25 },
    });
    assertEquals(rTimeout, { ok: false, motivo: "envio_falhou" });

    const rErro = await enviarComprovantePedido({
      supabase: bErro.supabase as never,
      orderId: UUID_PEDIDO,
      deps: { resolverRemetente: () => Promise.resolve(REMETENTE), enviarEmail: () => Promise.resolve(), tempoLimiteBancoMs: 50 },
    });
    assertEquals(rErro, { ok: false, motivo: "envio_falhou" });
    const texto = logs.join("\n");
    assert(texto.includes("55P03"), `esperava code seguro: ${texto}`);
    assertEquals(texto.includes("detalhe-bruto-reserva"), false, `vazou erroReserva.message: ${texto}`);
    assertEquals(texto.includes("segredo-db"), false, `vazou segredo-db: ${texto}`);
  } finally {
    console.error = originalError;
    bTimeout.limpar();
    bErro.limpar();
  }
});

Deno.test("comprovante: timeout em reivindicar_* que depois resolve data===true aciona limpeza tardia (devolverReserva) via EdgeRuntime.waitUntil", async () => {
  const b = criarBancoComprovante({ atrasoEm: "reserva", atrasoMs: 55, reservaResultado: true });
  const originalError = console.error;
  const edgeRuntimeOriginal = (globalThis as { EdgeRuntime?: unknown }).EdgeRuntime;
  const tarefasWaitUntil: Promise<unknown>[] = [];
  console.error = () => {};
  (globalThis as { EdgeRuntime?: { waitUntil: (p: Promise<unknown>) => void } }).EdgeRuntime = {
    waitUntil: (p: Promise<unknown>) => {
      tarefasWaitUntil.push(p);
    },
  };
  try {
    const r = await enviarComprovantePedido({
      supabase: b.supabase as never,
      orderId: UUID_PEDIDO,
      deps: {
        resolverRemetente: () => Promise.resolve(REMETENTE),
        enviarEmail: () => Promise.resolve(),
        tempoLimiteBancoMs: 20,
      },
    });
    assertEquals(r, { ok: false, motivo: "envio_falhou" });
    assertEquals(tarefasWaitUntil.length, 1, "limpeza tardia deve ser registrada no EdgeRuntime.waitUntil");
    await Promise.all(tarefasWaitUntil);
    assertEquals(
      b.chamadasRpc.includes("liberar_email_de_confirmacao"),
      true,
      "quando a reserva tardia resolve data===true, devolverReserva precisa liberar a marca",
    );
  } finally {
    console.error = originalError;
    if (edgeRuntimeOriginal === undefined) {
      delete (globalThis as { EdgeRuntime?: unknown }).EdgeRuntime;
    } else {
      (globalThis as { EdgeRuntime?: unknown }).EdgeRuntime = edgeRuntimeOriginal;
    }
    b.limpar();
  }
});

Deno.test("comprovante: timeout em reivindicar_* que depois resolve data===false ou erro NÃO chama devolverReserva (preserva reserva alheia)", async () => {
  const originalError = console.error;
  const edgeRuntimeOriginal = (globalThis as { EdgeRuntime?: unknown }).EdgeRuntime;
  console.error = () => {};
  try {
    for (
      const caso of [
        { rotulo: "data === false", opcoes: { atrasoEm: "reserva", atrasoMs: 55, reservaResultado: false } },
        {
          rotulo: "error da RPC",
          opcoes: { atrasoEm: "reserva", atrasoMs: 55, erroEm: { reserva: { code: "57014", message: "timeout db" } } },
        },
      ]
    ) {
      const b = criarBancoComprovante(caso.opcoes);
      const tarefasWaitUntil: Promise<unknown>[] = [];
      (globalThis as { EdgeRuntime?: { waitUntil: (p: Promise<unknown>) => void } }).EdgeRuntime = {
        waitUntil: (p: Promise<unknown>) => {
          tarefasWaitUntil.push(p);
        },
      };
      try {
        const r = await enviarComprovantePedido({
          supabase: b.supabase as never,
          orderId: UUID_PEDIDO,
          deps: {
            resolverRemetente: () => Promise.resolve(REMETENTE),
            enviarEmail: () => Promise.resolve(),
            tempoLimiteBancoMs: 20,
          },
        });
        assertEquals(r, { ok: false, motivo: "envio_falhou" }, caso.rotulo);
        assertEquals(tarefasWaitUntil.length, 1, `${caso.rotulo}: limpeza tardia registrada`);
        await Promise.all(tarefasWaitUntil);
        assertEquals(
          b.chamadasRpc.includes("liberar_email_de_confirmacao"),
          false,
          `${caso.rotulo}: NUNCA pode devolver reserva que não foi desta chamada`,
        );
      } finally {
        b.limpar();
      }
    }
  } finally {
    console.error = originalError;
    if (edgeRuntimeOriginal === undefined) {
      delete (globalThis as { EdgeRuntime?: unknown }).EdgeRuntime;
    } else {
      (globalThis as { EdgeRuntime?: unknown }).EdgeRuntime = edgeRuntimeOriginal;
    }
  }
});

Deno.test("comprovante: releitura da marca (:715) travada -> envio_falhou (sem mentir ja_enviado)", async () => {
  const b = criarBancoComprovante({ reservaResultado: false, atrasoEm: "marca" });
  const originalError = console.error;
  console.error = () => {};
  try {
    const r = await enviarComprovantePedido({
      supabase: b.supabase as never,
      orderId: UUID_PEDIDO,
      deps: { resolverRemetente: () => Promise.resolve(REMETENTE), enviarEmail: () => Promise.resolve(), tempoLimiteBancoMs: 25 },
    });
    assertEquals(r, { ok: false, motivo: "envio_falhou" });
  } finally {
    console.error = originalError;
    b.limpar();
  }
});

Deno.test("comprovante: timeout pós-reserva em itens (:735), endereço (:765) ou estado (:791) DEVOLVE a reserva e retorna envio_falhou", async () => {
  const originalError = console.error;
  console.error = () => {};
  try {
    for (const etapa of ["itens", "endereco", "pedidoAtual"] as const) {
      const b = criarBancoComprovante({ atrasoEm: etapa });
      let enviou = 0;
      try {
        const r = await enviarComprovantePedido({
          supabase: b.supabase as never,
          orderId: UUID_PEDIDO,
          deps: {
            resolverRemetente: () => Promise.resolve(REMETENTE),
            enviarEmail: () => {
              enviou++;
              return Promise.resolve();
            },
            tempoLimiteBancoMs: 25,
          },
        });
        assertEquals(r, { ok: false, motivo: "envio_falhou" }, `etapa ${etapa}`);
        assertEquals(enviou, 0, `etapa ${etapa}: não pode enviar e-mail`);
        assertEquals(
          b.chamadasRpc.includes("liberar_email_de_confirmacao"),
          true,
          `etapa ${etapa}: precisa devolver a reserva após timeout`,
        );
      } finally {
        b.limpar();
      }
    }
  } finally {
    console.error = originalError;
  }
});

Deno.test("comprovante: timeout em enfeites (variacoesDosItens :751 e store_config :784) NÃO derruba o envio", async () => {
  const originalWarn = console.warn;
  const originalLog = console.log;
  console.warn = () => {};
  console.log = () => {};
  try {
    for (const etapa of ["variacoes", "config"] as const) {
      const b = criarBancoComprovante({ atrasoEm: etapa });
      let htmlRecebido = "";
      try {
        const r = await enviarComprovantePedido({
          supabase: b.supabase as never,
          orderId: UUID_PEDIDO,
          deps: {
            resolverRemetente: () => Promise.resolve(REMETENTE),
            enviarEmail: (args) => {
              htmlRecebido = args.html;
              return Promise.resolve();
            },
            tempoLimiteBancoMs: 25,
          },
        });
        assertEquals(r, { ok: true }, `etapa ${etapa}: enfeite lento não pode derrubar comprovante`);
        assert(htmlRecebido.includes("Camisa"), `etapa ${etapa}: comprovante precisa sair com os itens`);
        if (etapa === "variacoes") {
          assertEquals(htmlRecebido.includes("Tamanho: M"), false, "variação estourada deve cair no nome simples");
        }
        if (etapa === "config") {
          assertEquals(htmlRecebido.includes("Loja Teste"), false, "store_config estourado deve sair sem nome da loja");
        }
      } finally {
        b.limpar();
      }
    }

    // Também testa `variacoesDosItens` diretamente com timeout
    const bDir = criarBancoComprovante({ atrasoEm: "variacoes" });
    try {
      const mapa = await variacoesDosItens(bDir.supabase as never, [{ variant_id: "v1" }], 25);
      assertEquals(mapa.size, 0);
    } finally {
      bDir.limpar();
    }
  } finally {
    console.warn = originalWarn;
    console.log = originalLog;
  }
});
