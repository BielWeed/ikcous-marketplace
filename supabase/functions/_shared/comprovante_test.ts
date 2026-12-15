import {
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  AVISO_DE_ACEITE_DA_CONTA,
  AVISO_DE_ACEITE_DA_VISITANTE,
} from "../../../src/lib/aviso-de-aceite-da-visitante.ts";
import { avisoDeJurosDoParcelamento } from "../../../src/lib/forma-de-pagamento.ts";
import {
  INICIO_DA_REGRA_DE_CONTA_ISO,
  PRAZO_DA_CONTA_MS,
  PRAZO_DO_VISITANTE_MS,
} from "./aviso-visitante-vence.ts";
import {
  enviarComprovantePedido,
  fonteDoEnderecoDoComprovante,
  htmlDoPedido,
  ORCAMENTO_DO_ENVIO_MS,
} from "./comprovante.ts";

/**
 * O miolo (`enviarComprovantePedido`) e' o que `send-order-confirmation`
 * (HTTP, chamado pelo navegador) e `webhook-mercadopago` (import direto)
 * dividem agora. Os testes de HTML/texto continuam em
 * `send-order-confirmation/index_test.ts` (a função é reexportada de lá);
 * esta suíte prova o FLUXO: reserva, leitura, envio e liberação em falha —
 * o que só existe uma vez chamando de verdade, com um `supabase` falso.
 *
 * PROVA: a ordem (falha fechada ANTES de reservar), a trava anti-duplicata
 * (reserva por RPC), a liberação da reserva quando o envio falha, e que o
 * caminho de sucesso não depende de nenhuma leitura de header/chave — só do
 * `supabase` que foi passado.
 *
 * NÃO PROVA: que o e-mail sai de verdade (SMTP real) — mesma ressalva do
 * `_shared/smtp_test.ts`. Por isso o caminho "envia com sucesso" injeta um
 * `enviarEmail` falso via `deps`; sem essa injeção, testar o sucesso
 * exigiria tocar a rede de verdade, o que esta suíte nunca faz.
 */

const UUID_PEDIDO = "d77c6616-c389-4caa-b5c1-9a8d7af77f72";

// O remetente que `resolverRemetente` devolve (14/10/2026): o resolvedor real
// e testado em `email-da-loja_test.ts`; aqui ele entra como dubla.
const REMETENTE_DE_TESTE = {
  origem: "ambiente",
  usuario: "loja@exemplo.com",
  senha: "senha-de-teste",
  motivo: null,
  reserva: null,
};
const REMETENTE_NENHUM = {
  origem: "nenhum",
  usuario: null,
  senha: null,
  motivo: "sem_registro",
  reserva: null,
};

type Chamada = { tipo: "rpc" | "from"; nome: string; args?: unknown };

/**
 * Um único fake, configurável por tabela. `.eq(...)` devolve um objeto que é
 * AO MESMO TEMPO "thenable" (para o caminho de `marketplace_order_items`,
 * que o código de produção nunca fecha com `.maybeSingle()`) e portador de
 * `.maybeSingle()` (para `marketplace_orders`/`user_addresses`). `.limit(n)`
 * cobre `store_config`, que fecha com `.limit(1).maybeSingle()`.
 */
function clienteFalso(opts: {
  pedido?: Record<string, unknown> | null;
  erroLeituraPedido?: unknown;
  erroReleituraPedido?: unknown;
  erroLeituraItens?: unknown;
  erroLeituraEndereco?: unknown;
  itens?: Array<Record<string, unknown>>;
  storeConfig?: Record<string, unknown> | null;
  endereco?: Record<string, unknown> | null;
  reservou?: boolean;
  erroReserva?: unknown;
  chamadas?: Chamada[];
  // Variações (product_variants) que a busca em lote devolve, e como ela
  // pode FALHAR: resultado com `error`, exceção síncrona ou promessa rejeitada.
  variantes?: Array<Record<string, unknown>>;
  falhaVariantes?: "erro" | "lanca" | "rejeita";
  consultasDeVariantes?: Array<{ colunas: string; coluna: string; ids: unknown[] }>;
  // A consulta do e-mail da CONTA (`auth.admin.getUserById`): por padrão devolve
  // "usuário sem e-mail" sem erro; os testes de falha passageira trocam por uma
  // função que devolve `{ error }` ou lança.
  getUserById?: (id: string) => Promise<{ data: unknown; error: unknown }>;
  // Banco FIEL na projeção: devolve do pedido SÓ as colunas que o `select` pediu
  // (como o PostgREST). Sem isto o fake entrega a linha inteira e uma coluna
  // esquecida na lista do `select` passa batida (caça de mutação, 02/12/2026).
  projetarPedido?: boolean;
  // Cada lista de colunas pedida à tabela `marketplace_orders`, na ordem.
  colunasDoPedido?: string[];
}) {
  const chamadas = opts.chamadas ?? [];

  const resultadoPara = (tabela: string): { data: unknown; error: unknown } => {
    chamadas.push({ tipo: "from", nome: tabela });
    switch (tabela) {
      case "marketplace_orders":
        return opts.erroLeituraPedido
          ? { data: null, error: opts.erroLeituraPedido }
          : { data: opts.pedido ?? null, error: null };
      case "marketplace_order_items":
        return opts.erroLeituraItens
          ? { data: null, error: opts.erroLeituraItens }
          : { data: opts.itens ?? [], error: null };
      case "user_addresses":
        return { data: opts.endereco ?? null, error: opts.erroLeituraEndereco ?? null };
      case "store_config":
        return { data: opts.storeConfig ?? null, error: null };
      default:
        return { data: null, error: null };
    }
  };

  return {
    rpc: async (nome: string, args: Record<string, unknown>) => {
      chamadas.push({ tipo: "rpc", nome, args });
      if (nome === "reivindicar_email_de_confirmacao") {
        if (opts.erroReserva) return { data: null, error: opts.erroReserva };
        return { data: opts.reservou ?? true, error: null };
      }
      return { data: null, error: null };
    },
    from(tabela: string) {
      return {
        select(colunas: string) {
          return {
            // Busca em LOTE de variações: `.in("id", [...])`. O fake só
            // aceita isto para `product_variants` — qualquer outra tabela
            // com `.in` é um erro do teste, não do código.
            in(coluna: string, ids: unknown[]) {
              if (tabela !== "product_variants") {
                throw new Error(`fake: .in() inesperado em ${tabela}`);
              }
              opts.consultasDeVariantes?.push({ colunas, coluna, ids });
              chamadas.push({ tipo: "from", nome: tabela });
              if (opts.falhaVariantes === "lanca") {
                throw new Error("fake: product_variants explodiu");
              }
              if (opts.falhaVariantes === "rejeita") {
                return Promise.reject(new Error("fake: product_variants rejeitou"));
              }
              const resultado =
                opts.falhaVariantes === "erro"
                  ? { data: null, error: { message: "permission denied" } }
                  : { data: opts.variantes ?? [], error: null };
              return Promise.resolve(resultado);
            },
            eq(_coluna: string, _valor: unknown) {
              const resultado =
                tabela === "marketplace_orders" &&
                  colunas === "confirmation_email_sent_at" && opts.erroReleituraPedido
                  ? { data: null, error: opts.erroReleituraPedido }
                  : resultadoPara(tabela);
              // Espelha a projeção do banco para a coluna que alimenta o aviso.
              const dados = resultado.data;
              if (tabela === "marketplace_orders") opts.colunasDoPedido?.push(colunas);
              if (tabela === "marketplace_orders" && dados && typeof dados === "object" &&
                !colunas.split(",").some((coluna) => coluna.trim() === "parcelas")) {
                const copia = { ...dados } as Record<string, unknown>;
                delete copia.parcelas;
                resultado.data = copia;
              }
              if (tabela === "marketplace_orders" && opts.projetarPedido && resultado.data &&
                typeof resultado.data === "object") {
                const pedidas = new Set(colunas.split(",").map((coluna) => coluna.trim()));
                resultado.data = Object.fromEntries(
                  Object.entries(resultado.data as Record<string, unknown>).filter(([chave]) =>
                    pedidas.has(chave)
                  ),
                );
              }
              return {
                maybeSingle: async () => resultado,
                then: (resolve: (v: unknown) => void) => resolve(resultado),
              };
            },
            limit(_n: number) {
              const resultado = resultadoPara(tabela);
              return { maybeSingle: async () => resultado };
            },
          };
        },
      };
    },
    auth: {
      admin: {
        getUserById:
          opts.getUserById ?? (async (_id: string) => ({ data: { user: null }, error: null })),
      },
    },
  };
}

// --- falha fechada: SMTP não configurado -----------------------------------

Deno.test("SMTP não configurado -> sem_remetente, e NADA é lido nem reservado (falha fechada ANTES de reservar)", async () => {
  const chamadas: Chamada[] = [];
  const supabase = clienteFalso({ chamadas });

  const desfecho = await enviarComprovantePedido({
    supabase: supabase as never,
    orderId: UUID_PEDIDO,
    deps: { resolverRemetente: async () => REMETENTE_NENHUM },
  });

  assertEquals(desfecho, { ok: false, motivo: "sem_remetente" });
  assertEquals(chamadas.length, 0, "nada deveria ter sido lido nem reservado antes de saber que pode enviar");
});

// --- pedido não encontrado --------------------------------------------------

Deno.test("pedido inexistente -> sem_pedido, reserva NÃO chamada", async () => {
  const chamadas: Chamada[] = [];
  const supabase = clienteFalso({ pedido: null, chamadas });

  const desfecho = await enviarComprovantePedido({
    supabase: supabase as never,
    orderId: UUID_PEDIDO,
    deps: { resolverRemetente: async () => REMETENTE_DE_TESTE },
  });

  assertEquals(desfecho, { ok: false, motivo: "sem_pedido" });
  assertEquals(chamadas.some((c) => c.tipo === "rpc"), false);
});

// --- leitura do pedido falha -------------------------------------------------

Deno.test("leitura do pedido falha -> envio_falhou", async () => {
  const supabase = clienteFalso({ erroLeituraPedido: { message: "connection reset" } });

  const desfecho = await enviarComprovantePedido({
    supabase: supabase as never,
    orderId: UUID_PEDIDO,
    deps: { resolverRemetente: async () => REMETENTE_DE_TESTE },
  });

  assertEquals(desfecho, { ok: false, motivo: "envio_falhou" });
});

// --- sem destinatário --------------------------------------------------------

Deno.test("pedido sem e-mail em lugar nenhum -> sem_destinatario, reserva NÃO é gasta", async () => {
  const chamadas: Chamada[] = [];
  const pedido = { id: UUID_PEDIDO, customer_data: {}, user_id: null };
  const supabase = clienteFalso({ pedido, chamadas });

  const desfecho = await enviarComprovantePedido({
    supabase: supabase as never,
    orderId: UUID_PEDIDO,
    deps: { resolverRemetente: async () => REMETENTE_DE_TESTE },
  });

  assertEquals(desfecho, { ok: false, motivo: "sem_destinatario" });
  assertEquals(
    chamadas.some((c) => c.tipo === "rpc" && c.nome === "reivindicar_email_de_confirmacao"),
    false,
    "sem para onde mandar, a reserva não pode ser gasta — fica disponível para o dia em que o dado aparecer",
  );
});

// --- a trava anti-duplicata: reserva -----------------------------------------

Deno.test("reserva falha (erro de banco) -> envio_falhou", async () => {
  const pedido = { id: UUID_PEDIDO, customer_data: { email: "cliente@exemplo.com" } };
  const supabase = clienteFalso({ pedido, erroReserva: { message: "connection reset" } });

  const desfecho = await enviarComprovantePedido({
    supabase: supabase as never,
    orderId: UUID_PEDIDO,
    deps: { resolverRemetente: async () => REMETENTE_DE_TESTE },
  });

  assertEquals(desfecho, { ok: false, motivo: "envio_falhou" });
});

Deno.test("reserva devolve false ('já enviado') -> ja_enviado, e o e-mail NUNCA é tentado", async () => {
  const pedido = {
    id: UUID_PEDIDO,
    customer_data: { email: "cliente@exemplo.com" },
    confirmation_email_sent_at: "2026-11-17T10:00:00Z",
  };
  const supabase = clienteFalso({ pedido, reservou: false });
  let enviarEmailChamado = false;

  const desfecho = await enviarComprovantePedido({
    supabase: supabase as never,
    orderId: UUID_PEDIDO,
    deps: {
      resolverRemetente: async () => REMETENTE_DE_TESTE,
      enviarEmail: async () => {
        enviarEmailChamado = true;
      },
    },
  });

  assertEquals(desfecho, { ok: false, motivo: "ja_enviado" });
  assertEquals(enviarEmailChamado, false, "a trava é a reserva, e ela venceu ANTES de qualquer tentativa de envio");
});

Deno.test("reserva negada sem marca de envio -> teto_diario, sem enviar nem liberar reserva", async () => {
  const chamadas: Chamada[] = [];
  const supabase = clienteFalso({
    pedido: {
      id: UUID_PEDIDO,
      customer_data: { email: "cliente@exemplo.com" },
      confirmation_email_sent_at: null,
    },
    reservou: false,
    chamadas,
  });
  let envios = 0;

  const desfecho = await enviarComprovantePedido({
    supabase: supabase as never,
    orderId: UUID_PEDIDO,
    deps: {
      resolverRemetente: () => Promise.resolve(REMETENTE_DE_TESTE),
      enviarEmail: () => { envios++; return Promise.resolve(); },
    },
  });

  assertEquals(desfecho, { ok: false, motivo: "teto_diario" });
  assertEquals(envios, 0);
  assertEquals(chamadas.filter((c) => c.tipo === "rpc").map((c) => c.nome), [
    "reivindicar_email_de_confirmacao",
  ]);
});

Deno.test("reserva negada e releitura da marca falha -> envio_falhou, sem afirmar entrega ou teto", async () => {
  const supabase = clienteFalso({
    pedido: { id: UUID_PEDIDO, customer_data: { email: "cliente@exemplo.com" } },
    reservou: false,
    erroReleituraPedido: { message: "connection reset" },
  });

  const desfecho = await enviarComprovantePedido({
    supabase: supabase as never,
    orderId: UUID_PEDIDO,
    deps: { resolverRemetente: () => Promise.resolve(REMETENTE_DE_TESTE) },
  });

  assertEquals(desfecho, { ok: false, motivo: "envio_falhou" });
});

Deno.test("reserva concedida -> a RPC 'reivindicar_email_de_confirmacao' é chamada com p_order_id certo, e o desfecho é ok:true", async () => {
  const pedido = { id: UUID_PEDIDO, customer_data: { email: "cliente@exemplo.com" } };
  const chamadas: Chamada[] = [];
  const supabase = clienteFalso({ pedido, reservou: true, chamadas });

  const desfecho = await enviarComprovantePedido({
    supabase: supabase as never,
    orderId: UUID_PEDIDO,
    deps: { resolverRemetente: async () => REMETENTE_DE_TESTE, enviarEmail: async () => {} },
  });

  assertEquals(desfecho, { ok: true });
  const chamadaReserva = chamadas.find(
    (c) => c.tipo === "rpc" && c.nome === "reivindicar_email_de_confirmacao",
  ) as { args: Record<string, unknown> } | undefined;
  assertEquals(chamadaReserva?.args.p_order_id, UUID_PEDIDO);
});

// --- sucesso: envia e devolve ok:true ----------------------------------------

Deno.test("leitura dos itens falha depois de reservar -> não envia, libera a reserva e permite tentar de novo", async () => {
  const chamadas: Chamada[] = [];
  const opcoes = {
    pedido: { id: UUID_PEDIDO, customer_data: { email: "cliente@exemplo.com" } },
    erroLeituraItens: { message: "connection reset" } as unknown,
    itens: [{ product_name: "Produto", quantity: 1, price: 10 }],
    chamadas,
  };
  const cliente = clienteFalso(opcoes);
  let reservado = false;
  let envios = 0;
  const supabase = {
    ...cliente,
    rpc: async (nome: string, args: Record<string, unknown>) => {
      const resultado = await cliente.rpc(nome, args);
      if (nome === "reivindicar_email_de_confirmacao") {
        const ganhou = !reservado;
        reservado = true;
        return { data: ganhou, error: null };
      }
      if (nome === "liberar_email_de_confirmacao") reservado = false;
      return resultado;
    },
  };
  const enviar = () => enviarComprovantePedido({
    supabase: supabase as never,
    orderId: UUID_PEDIDO,
    deps: {
      resolverRemetente: async () => REMETENTE_DE_TESTE,
      enviarEmail: async () => { envios++; },
    },
  });

  assertEquals(await enviar(), { ok: false, motivo: "envio_falhou" });
  assertEquals(envios, 0);
  assertEquals(reservado, false);
  assertEquals(chamadas.at(-1), {
    tipo: "rpc", nome: "liberar_email_de_confirmacao", args: { p_order_id: UUID_PEDIDO },
  });
  opcoes.erroLeituraItens = null;
  assertEquals(await enviar(), { ok: true });
  assertEquals(envios, 1);
});

Deno.test("reserva concedida + SMTP configurado -> envia com o texto certo e devolve ok:true", async () => {
  const pedido = {
    id: UUID_PEDIDO,
    customer_data: { email: "cliente@exemplo.com" },
    subtotal: 100,
    total: 100,
    payment_method: "pix",
    payment_status: "aguardando",
  };
  const itens = [{ product_name: "Blusa", quantity: 1, price: 100 }];
  const chamadasEnvio: Array<{ para: string; assunto: string; html: string }> = [];
  const supabase = clienteFalso({
    pedido,
    itens,
    storeConfig: { store_name: "Loja Teste" },
    reservou: true,
  });

  const desfecho = await enviarComprovantePedido({
    supabase: supabase as never,
    orderId: UUID_PEDIDO,
    deps: {
      resolverRemetente: async () => REMETENTE_DE_TESTE,
      enviarEmail: async (args) => {
        chamadasEnvio.push(args);
      },
    },
  });

  assertEquals(desfecho, { ok: true });
  assertEquals(chamadasEnvio.length, 1);
  assertEquals(chamadasEnvio[0].para, "cliente@exemplo.com");
  assertStringIncludes(chamadasEnvio[0].assunto, "Loja Teste");
  assertStringIncludes(chamadasEnvio[0].html, "Blusa");
});

// --- RETIRADA NA LOJA (release 1.5.3): o e-mail diz ONDE retirar ------------
//
// O pedido de retirada nasce (migration 20261169000000) com
// customer_data.shipping_option_id = 'store-pickup' e o RETRATO do endereço
// da loja em customer_data.pickup_address. O comprovante tem de mostrar
// "Retirada na loja" + esse endereço + o aviso neutro de consultar a loja (sem
// prazo inventado), e o endereço da CLIENTE continua lá, rotulado como dela
// — nunca "Entrega em", que prometeria uma entrega que não existe.

async function htmlDoPedidoEnviado(
  customerData: Record<string, unknown>,
): Promise<string> {
  const chamadasEnvio: Array<{ para: string; assunto: string; html: string }> = [];
  const supabase = clienteFalso({
    pedido: {
      id: UUID_PEDIDO,
      customer_data: { email: "cliente@exemplo.com", ...customerData },
      subtotal: 100,
      shipping: 0,
      total: 100,
      payment_method: "cash",
      payment_status: null,
    },
    itens: [{ product_name: "Blusa", quantity: 1, price: 100 }],
    storeConfig: { store_name: "Loja Teste" },
    reservou: true,
  });
  const desfecho = await enviarComprovantePedido({
    supabase: supabase as never,
    orderId: UUID_PEDIDO,
    deps: {
      resolverRemetente: async () => REMETENTE_DE_TESTE,
      enviarEmail: async (args) => {
        chamadasEnvio.push(args);
      },
    },
  });
  assertEquals(desfecho, { ok: true });
  return chamadasEnvio[0].html;
}

Deno.test("retirada na loja -> e-mail mostra 'Retirada na loja' + endereço da loja + aviso neutro; o da cliente fica rotulado como dela", async () => {
  const html = await htmlDoPedidoEnviado({
    shipping_option_id: "store-pickup",
    pickup_address: "Rua Ficticia da Loja, 100 - Centro",
    street: "Rua da Cliente",
    number: "7",
    city: "Cidade Teste",
    state: "MG",
    cep: "38500-000",
  });
  assertStringIncludes(html, "Retirada na loja");
  assertStringIncludes(html, "Rua Ficticia da Loja, 100 - Centro");
  assertStringIncludes(html, "Para informações sobre a retirada, consulte seu pedido ou fale com a loja.");
  assertStringIncludes(html, "Endereço do cliente");
  assertStringIncludes(html, "Rua da Cliente");
  assertEquals(html.includes("Entrega em"), false);
});

for (const [metodo, rotulo] of [
  ["cash", "Dinheiro na retirada"],
  ["pix", "PIX na retirada"],
  ["card", "Cartão na retirada"],
] as const) {
  Deno.test(`retirada na loja + ${metodo} -> e-mail diz '${rotulo}', nunca 'na entrega'`, async () => {
    const html = await htmlDoComprovante(metodo, "online", {
      customer_data: {
        email: "cliente@exemplo.com",
        shipping_option_id: "store-pickup",
      },
    });
    assertStringIncludes(html, `>${rotulo}<`);
    assertEquals(html.includes("na entrega"), false);
  });
}

Deno.test("retirada na loja + PIX online pago -> e-mail mantém 'PIX pelo site'", async () => {
  const html = await htmlDoComprovante("online", "online", {
    metodo_online: "pix",
    customer_data: {
      email: "cliente@exemplo.com",
      shipping_option_id: "store-pickup",
    },
  });
  assertStringIncludes(html, ">PIX pelo site<");
  assertEquals(html.includes("na entrega"), false);
});

Deno.test("retirada na loja + cupom de 100% -> e-mail mantém 'Sem valor a pagar'", async () => {
  const html = await htmlDoComprovante("cash", "online", {
    subtotal: 100,
    discount: 100,
    shipping: 0,
    total: 0,
    customer_data: {
      email: "cliente@exemplo.com",
      shipping_option_id: "store-pickup",
    },
  });
  assertStringIncludes(html, ">Sem valor a pagar<");
  assertEquals(html.includes("na entrega"), false);
  assertEquals(html.includes("Dinheiro na retirada"), false);
});

Deno.test("entrega local (controle) -> e-mail segue com 'Entrega em' e SEM bloco de retirada", async () => {
  const html = await htmlDoPedidoEnviado({
    shipping_option_id: "local-delivery",
    street: "Rua da Cliente",
    number: "7",
  });
  assertStringIncludes(html, "Entrega em");
  assertStringIncludes(html, ">Dinheiro na entrega<");
  assertEquals(html.includes("Retirada na loja"), false);
  assertEquals(html.includes("Aguarde a confirmação da loja"), false);
});

Deno.test("id de retirada SEM o retrato do endereço (pedido forjado/antigo) -> não inventa endereço de retirada", async () => {
  const html = await htmlDoPedidoEnviado({
    shipping_option_id: "store-pickup",
    street: "Rua da Cliente",
    number: "7",
  });
  assertStringIncludes(html, "Retirada na loja");
  assertStringIncludes(html, "Para informações sobre a retirada, consulte seu pedido ou fale com a loja.");
  assertStringIncludes(html, "Endereço do cliente");
});

Deno.test("retirada na loja com só destination_cep (sem endereço de casa) -> omite 'Endereço do cliente'", async () => {
  const html = await htmlDoPedidoEnviado({
    shipping_option_id: "store-pickup",
    pickup_address: "Rua Ficticia da Loja, 100 - Centro",
    address: null,
    destination_cep: "38500000",
  });
  assertStringIncludes(html, "Retirada na loja");
  assertStringIncludes(html, "Rua Ficticia da Loja, 100 - Centro");
  assertEquals(html.includes("Endereço do cliente"), false);
  assertEquals(html.includes("38500000"), false);

  // Mesmo com CEP mascarado, continua sendo só CEP e não endereço de casa.
  const htmlMascarado = await htmlDoPedidoEnviado({
    shipping_option_id: "store-pickup",
    pickup_address: "Rua Ficticia da Loja, 100 - Centro",
    address: null,
    destination_cep: "38500-000",
  });
  assertEquals(htmlMascarado.includes("Endereço do cliente"), false);
  assertEquals(htmlMascarado.includes("38500-000"), false);
});

Deno.test("retirada na loja com endereço completo em customer_data.address -> mantém 'Endereço do cliente'", async () => {
  const html = await htmlDoPedidoEnviado({
    shipping_option_id: "store-pickup",
    pickup_address: "Rua Ficticia da Loja, 100 - Centro",
    destination_cep: "38500000",
    address: {
      street: "Rua da Cliente",
      number: "7",
      neighborhood: "Centro",
      city: "Cidade Teste",
      state: "MG",
      cep: "38500-000",
    },
  });
  assertStringIncludes(html, "Retirada na loja");
  assertStringIncludes(html, "Endereço do cliente");
  assertStringIncludes(html, "Rua da Cliente, 7");
});

// --- canal presencial: o canal sai do BANCO e chega ao e-mail ----------------
//
// Os testes de htmlDoPedido passam o canal na mão; este prova a única linha
// que liga as duas pontas (a coluna `canal` no select e o
// `canal: String(pedido.canal ?? "online")` do montador) — ressalva da
// revisão de C4.3.

Deno.test("pedido com canal 'presencial' no banco -> o e-mail abre com 'Compra na loja'; sem canal, não", async () => {
  async function htmlEnviadoPara(canal: string | undefined): Promise<string> {
    const pedido: Record<string, unknown> = {
      id: UUID_PEDIDO,
      customer_data: { email: "cliente@exemplo.com" },
      subtotal: 100,
      total: 100,
      payment_method: "cash",
      payment_status: "recebido_na_entrega",
    };
    if (canal !== undefined) pedido.canal = canal;
    const chamadasEnvio: Array<{ para: string; assunto: string; html: string }> = [];
    const supabase = clienteFalso({
      pedido,
      itens: [{ product_name: "Blusa", quantity: 1, price: 100 }],
      storeConfig: { store_name: "Loja Teste" },
      reservou: true,
    });
    const desfecho = await enviarComprovantePedido({
      supabase: supabase as never,
      orderId: UUID_PEDIDO,
      deps: {
        resolverRemetente: async () => REMETENTE_DE_TESTE,
        enviarEmail: async (args) => {
          chamadasEnvio.push(args);
        },
      },
    });
    assertEquals(desfecho, { ok: true });
    assertEquals(chamadasEnvio.length, 1);
    return chamadasEnvio[0].html;
  }

  assertStringIncludes(await htmlEnviadoPara("presencial"), "Compra na loja");
  assertEquals((await htmlEnviadoPara(undefined)).includes("Compra na loja"), false);
});

// --- D3: a forma de pagamento do e-mail do BALCÃO não fala de entrega --------
//
// Defeito medido (spec do balcão, 28/09): venda de balcão pelo caminho real
// (`enviarComprovantePedido`, canal lido do banco) saía com "Dinheiro na
// entrega" / "PIX na entrega" / "Cartão na entrega". Aqui a ponta inteira:
// coluna `canal` -> montador -> `htmlDoPedido` -> rótulo no HTML enviado.

async function htmlDoComprovante(
  paymentMethod: string,
  canal: string | undefined,
  valores: Record<string, unknown> = {},
): Promise<string> {
  const pedido: Record<string, unknown> = {
    id: UUID_PEDIDO,
    customer_data: { email: "cliente@exemplo.com" },
    subtotal: 100,
    total: 100,
    payment_method: paymentMethod,
    payment_status: paymentMethod === "online" ? "pago" : "recebido_na_entrega",
    ...valores,
  };
  if (canal !== undefined) pedido.canal = canal;
  const enviados: Array<{ para: string; assunto: string; html: string }> = [];
  const supabase = clienteFalso({
    pedido,
    itens: [{ product_name: "Blusa", quantity: 1, price: 100 }],
    storeConfig: { store_name: "Loja Teste" },
    reservou: true,
  });
  const desfecho = await enviarComprovantePedido({
    supabase: supabase as never,
    orderId: UUID_PEDIDO,
    deps: {
      resolverRemetente: async () => REMETENTE_DE_TESTE,
      enviarEmail: async (args) => {
        enviados.push(args);
      },
    },
  });
  assertEquals(desfecho, { ok: true });
  assertEquals(enviados.length, 1);
  return enviados[0].html;
}

Deno.test("comprovante de crédito em 3x separa o total do pedido dos juros da fatura", async () => {
  const html = await htmlDoComprovante("online", "online", {
    metodo_online: "credito",
    parcelas: 3,
  });
  assertStringIncludes(html, ">Total do pedido<");
  assertStringIncludes(html, "Parcelado em 3x");
  assertStringIncludes(html, avisoDeJurosDoParcelamento(3));
});

Deno.test("HTML do comprovante não muda no crédito 1x, PIX, débito ou balcão", async () => {
  // SHA-256 do HTML inteiro gerado antes da correção, sem enviar e-mail.
  const casos = [
    ["online", "online", "credito", 1, "046e1448b85ef1a684220cb47687b8e2b3a04c60afdfcafc411d73417b4a03ab"],
    ["online", "online", "pix", 3, "cac16a038eec9fbe3e3eed6b3db3c8a26124c3b365fe2c087ab657149015f132"],
    ["online", "online", "debito", 3, "ee76957cc93a241974cdea5fd3be41afde10586bb56265ac3eabb6a0834a8195"],
    ["card", "presencial", "credito", 3, "993a877165f688c242178305c9372c2067390a68ad173e58442552f68bfaac59"],
  ] as const;
  for (const [metodo, canal, metodoOnline, parcelas, esperado] of casos) {
    const html = await htmlDoComprovante(metodo, canal, { metodo_online: metodoOnline, parcelas });
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(html));
    const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    assertEquals(hash, esperado, `HTML de ${canal}/${metodo}/${metodoOnline} mudou`);
  }
});

Deno.test("e-mail do BALCÃO diz a forma real paga na loja e nunca 'na entrega'", async () => {
  const dinheiro = await htmlDoComprovante("cash", "presencial");
  assertStringIncludes(dinheiro, "Forma de pagamento");
  assertStringIncludes(dinheiro, ">Dinheiro<");
  const pix = await htmlDoComprovante("pix", "presencial");
  assertStringIncludes(pix, ">PIX<");
  const cartao = await htmlDoComprovante("card", "presencial");
  assertStringIncludes(cartao, "Cartão na maquininha");
  for (const html of [dinheiro, pix, cartao]) {
    assertEquals(html.toLowerCase().includes("na entrega"), false);
  }
});

Deno.test("e-mail do SITE (não presencial) segue com o texto de sempre: 'na entrega' (não-regressão do D3)", async () => {
  assertStringIncludes(await htmlDoComprovante("cash", undefined), "Dinheiro na entrega");
  assertStringIncludes(await htmlDoComprovante("cash", "online"), "Dinheiro na entrega");
  assertStringIncludes(await htmlDoComprovante("pix", "online"), "PIX na entrega");
  assertStringIncludes(await htmlDoComprovante("card", "online"), "Cartão na entrega");
});

// --- Cupom de 100%: pedido de R$ 0,00 diz "Sem valor a pagar" (15/10/2026) ----
//
// Mesma regra das telas. O pedido segue gravado como "pagar na entrega"; só o
// TEXTO do comprovante muda.

Deno.test("e-mail de pedido de R$ 0,00 (cupom de 100%) diz 'Sem valor a pagar', nunca 'Dinheiro na entrega'", async () => {
  const zerado = { subtotal: 100, discount: 100, shipping: 0, total: 0 };
  for (const [metodo, canal] of [
    ["cash", undefined],
    ["pix", undefined],
    ["card", "online"],
    ["online", undefined],
    ["cash", "presencial"],
  ] as const) {
    const html = await htmlDoComprovante(metodo, canal, zerado);
    assertStringIncludes(html, "Forma de pagamento");
    assertStringIncludes(html, ">Sem valor a pagar<");
    assertEquals(html.toLowerCase().includes("na entrega"), false);
    assertEquals(html.includes("Dinheiro"), false);
  }
});

Deno.test("CONTROLE do e-mail: o mesmo pedido com total 10 e 100 mantém o texto de antes", async () => {
  assertStringIncludes(
    await htmlDoComprovante("cash", undefined, { subtotal: 10, total: 10 }),
    "Dinheiro na entrega",
  );
  assertStringIncludes(
    await htmlDoComprovante("cash", undefined, {}),
    "Dinheiro na entrega",
  );
  assertEquals(
    (await htmlDoComprovante("cash", undefined, { subtotal: 10, total: 10 })).includes("Sem valor a pagar"),
    false,
  );
  // Linha com total 0 mas a conta não fecha (150 - 0 + 20): NÃO é sem valor.
  assertStringIncludes(
    await htmlDoComprovante("cash", undefined, { subtotal: 150, discount: 0, shipping: 20, total: 0 }),
    "Dinheiro na entrega",
  );
});

// A conta do cupom de 100% tem de fechar no e-mail: Subtotal, Desconto e o
// Total zerado. Só o Total aparece no zero — Entrega e Desconto zerados seguem
// escondidos, e um pedido SEM total (ausente) também não ganha linha.
Deno.test("e-mail de pedido de R$ 0,00 mostra a linha Total com R$ 0,00 (a conta fecha)", async () => {
  const html = await htmlDoComprovante("cash", undefined, {
    subtotal: 100,
    discount: 100,
    shipping: 0,
    total: 0,
  });
  assertStringIncludes(html, ">Total<");
  assertStringIncludes(html, ">Subtotal<");
  assertStringIncludes(html, ">Desconto<");
  // Entrega zerada continua escondida.
  assertEquals(html.includes(">Entrega<"), false);
  // O Total zerado é a única linha da tabela de totais com "R$ 0,00".
  const depoisDoTotal = html.slice(html.indexOf(">Total<"));
  assertEquals(/R\$\s0,00/.test(depoisDoTotal), true);
});

Deno.test("CONTROLE do e-mail: sem total no pedido a linha Total continua ausente; desconto e entrega zerados seguem escondidos", async () => {
  const semTotal = await htmlDoComprovante("cash", undefined, { total: undefined });
  assertEquals(semTotal.includes(">Total<"), false);
  const comTotal = await htmlDoComprovante("cash", undefined, {
    subtotal: 10,
    discount: 0,
    shipping: 0,
    total: 10,
  });
  assertStringIncludes(comTotal, ">Total<");
  assertEquals(comTotal.includes(">Desconto<"), false);
  assertEquals(comTotal.includes(">Entrega<"), false);
});

// --- PIX pelo site: a abertura do e-mail depende do STATUS, não só do MÉTODO
//
// Achado de revisão de contexto limpo, 25/08/2026: mutar `comprovante.ts:331-
// 333` para `String(pedido.payment_method ?? "") === "online"` — removendo a
// checagem de `payment_status` — passava pelos 339 testes existentes. Nenhum
// deles chegava ao ramo `"online"`: o único teste de sucesso usa
// `payment_method: "pix"`. O par abaixo força os dois lados de
// `aguardandoPagamento` a se distinguirem por TEXTO real, não por selo — se o
// mutante voltar, um dos dois asserts abaixo cai.

Deno.test("PIX pelo site JÁ PAGO -> abertura de CONFIRMADO, nunca a de 'aguardando'", async () => {
  const pedido = {
    id: UUID_PEDIDO,
    customer_data: { email: "cliente@exemplo.com" },
    subtotal: 100,
    total: 100,
    payment_method: "online",
    payment_status: "pago",
  };
  const itens = [{ product_name: "Blusa", quantity: 1, price: 100 }];
  const chamadasEnvio: Array<{ para: string; assunto: string; html: string }> = [];
  const supabase = clienteFalso({
    pedido,
    itens,
    storeConfig: { store_name: "Loja Teste" },
    reservou: true,
  });

  const desfecho = await enviarComprovantePedido({
    supabase: supabase as never,
    orderId: UUID_PEDIDO,
    deps: {
      resolverRemetente: async () => REMETENTE_DE_TESTE,
      enviarEmail: async (args) => {
        chamadasEnvio.push(args);
      },
    },
  });

  assertEquals(desfecho, { ok: true });
  assertEquals(chamadasEnvio.length, 1);
  assertStringIncludes(
    chamadasEnvio[0].html,
    "Recebemos seu pedido. Guarde este e-mail: ele é o resumo do que você comprou.",
  );
  assertEquals(
    chamadasEnvio[0].html.includes("está aguardando a confirmação do pagamento"),
    false,
    "pedido online JÁ PAGO não pode dizer que está aguardando confirmação",
  );
});

Deno.test("PIX pelo site AINDA aguardando pagamento não envia nem consome a reserva", async () => {
  const pedido = {
    id: UUID_PEDIDO,
    customer_data: { email: "cliente@exemplo.com" },
    subtotal: 100,
    total: 100,
    payment_method: "online",
    payment_status: "aguardando",
  };
  const itens = [{ product_name: "Blusa", quantity: 1, price: 100 }];
  const chamadasEnvio: Array<{ para: string; assunto: string; html: string }> = [];
  const supabase = clienteFalso({
    pedido,
    itens,
    storeConfig: { store_name: "Loja Teste" },
    reservou: true,
  });

  const desfecho = await enviarComprovantePedido({
    supabase: supabase as never,
    orderId: UUID_PEDIDO,
    deps: {
      resolverRemetente: async () => REMETENTE_DE_TESTE,
      enviarEmail: async (args) => {
        chamadasEnvio.push(args);
      },
    },
  });

  assertEquals(desfecho, { ok: false, motivo: "pagamento_nao_confirmado" });
  assertEquals(chamadasEnvio.length, 0);
});

for (const status of [null, "aguardando", "recusado", "expirado", "estornado", "pago_apos_expirar", "recebido_na_entrega"]) {
  Deno.test(`online ${status}: não reivindica reserva; após pago ainda pode enviar`, async () => {
    const chamadas: Chamada[] = [];
    const pedido = {
      id: UUID_PEDIDO, payment_method: "online", payment_status: status,
      customer_data: { email: "cliente@exemplo.com" }, total: 100,
    };
    const supabase = clienteFalso({ pedido, chamadas, reservou: true });
    let envios = 0;
    const deps = {
      resolverRemetente: async () => REMETENTE_DE_TESTE,
      enviarEmail: async () => { envios++; },
    };
    const args = { supabase: supabase as never, orderId: UUID_PEDIDO, deps };
    assertEquals(await enviarComprovantePedido(args), { ok: false, motivo: "pagamento_nao_confirmado" });
    assertEquals(chamadas.filter(c => c.tipo === "rpc"), []);
    assertEquals(envios, 0);
    pedido.payment_status = "pago";
    assertEquals(await enviarComprovantePedido(args), { ok: true });
    assertEquals(envios, 1);
    assertEquals(chamadas.filter(c => c.nome === "reivindicar_email_de_confirmacao").length, 1);
  });
}

// --- Estado do pedido entre a reserva e o envio -----------------------------

for (
  const { caso, mudanca, esperado, totalDeEnvios } of [
    {
      caso: "pedido cancelado",
      mudanca: { status: "cancelled" },
      esperado: { ok: false, motivo: "pedido_cancelado" },
      totalDeEnvios: 0,
    },
    {
      caso: "pagamento estornado",
      mudanca: { payment_status: "estornado" },
      esperado: { ok: false, motivo: "pagamento_nao_confirmado" },
      totalDeEnvios: 0,
    },
    {
      caso: "pagamento muda para pago após expirar",
      mudanca: { payment_status: "pago_apos_expirar" },
      esperado: { ok: false, motivo: "pagamento_nao_confirmado" },
      totalDeEnvios: 0,
    },
    {
      caso: "pedido continua pago e ativo",
      mudanca: {},
      esperado: { ok: true },
      totalDeEnvios: 1,
    },
  ]
) {
  Deno.test(`comprovante depois da reserva: ${caso}`, async () => {
    const chamadas: Chamada[] = [];
    const opts = {
      pedido: {
        id: UUID_PEDIDO,
        status: "processing",
        payment_method: "online",
        payment_status: "pago",
        customer_data: { email: "cliente@example.org" },
        total: 100,
      },
      chamadas,
    };
    const supabase = clienteFalso(opts);
    const from = supabase.from;
    supabase.from = (tabela) => {
      // A leitura da loja acontece após a reserva, quando o e-mail está
      // quase pronto. A primeira leitura do pedido mantém a linha antiga.
      if (tabela === "store_config") opts.pedido = { ...opts.pedido, ...mudanca };
      return from(tabela);
    };
    let envios = 0;
    const desfecho = await enviarComprovantePedido({
      supabase: supabase as never,
      orderId: UUID_PEDIDO,
      deps: {
        resolverRemetente: async () => REMETENTE_DE_TESTE,
        enviarEmail: async () => {
          envios++;
        },
      },
    });

    assertEquals(envios, totalDeEnvios);
    assertEquals(desfecho, esperado);
    assertEquals(chamadas.filter((c) => c.tipo === "rpc").map((c) => c.nome), [
      "reivindicar_email_de_confirmacao",
    ]);
  });
}

// --- VARIAÇÃO (tamanho/cor) no e-mail do pedido -------------------------------
//
// Defeito medido (caçada de 14/10/2026): o banco grava como nome do item só o
// nome do PRODUTO; quem comprava o mesmo vestido em P e em G recebia duas
// linhas idênticas. A variação mora em `product_variants` (name = "Tamanho",
// value = "M") e o item do pedido a aponta por `variant_id`. A busca é UMA por
// pedido (em lote) e NUNCA derruba o envio: falhou, o e-mail sai com o nome
// simples, como sempre saiu.

const VARIANTE_P = "aaaaaaaa-0000-4000-8000-000000000001";
const VARIANTE_G = "aaaaaaaa-0000-4000-8000-000000000002";
const VARIANTE_APAGADA = "aaaaaaaa-0000-4000-8000-0000000000ff";

async function enviarComItens(
  itens: Array<Record<string, unknown>>,
  extras: {
    variantes?: Array<Record<string, unknown>>;
    falhaVariantes?: "erro" | "lanca" | "rejeita";
  } = {},
) {
  const consultasDeVariantes: Array<{ colunas: string; coluna: string; ids: unknown[] }> = [];
  const chamadas: Chamada[] = [];
  const enviados: Array<{ para: string; assunto: string; html: string }> = [];
  const supabase = clienteFalso({
    pedido: {
      id: UUID_PEDIDO,
      customer_data: { email: "cliente@exemplo.com" },
      subtotal: 200,
      total: 200,
      payment_method: "pix",
      payment_status: "aguardando",
    },
    itens,
    storeConfig: { store_name: "Loja Teste" },
    reservou: true,
    chamadas,
    consultasDeVariantes,
    ...extras,
  });
  const desfecho = await enviarComprovantePedido({
    supabase: supabase as never,
    orderId: UUID_PEDIDO,
    deps: {
      resolverRemetente: async () => REMETENTE_DE_TESTE,
      enviarEmail: async (args) => {
        enviados.push(args);
      },
    },
  });
  return { desfecho, enviados, consultasDeVariantes, chamadas };
}

const DOIS_TAMANHOS = [
  { product_name: "Vestido Midi Linho", quantity: 1, price: 100, variant_id: VARIANTE_P },
  { product_name: "Vestido Midi Linho", quantity: 1, price: 100, variant_id: VARIANTE_G },
];
const VARIANTES_P_E_G = [
  { id: VARIANTE_P, name: "Tamanho", value: "P" },
  { id: VARIANTE_G, name: "Tamanho", value: "G" },
];

Deno.test("mesmo vestido em P e em G -> o e-mail mostra os DOIS tamanhos, em linhas distintas", async () => {
  const { desfecho, enviados } = await enviarComItens(DOIS_TAMANHOS, {
    variantes: VARIANTES_P_E_G,
  });
  assertEquals(desfecho, { ok: true });
  assertEquals(enviados.length, 1);
  assertStringIncludes(enviados[0].html, "1× Vestido Midi Linho – Tamanho: P");
  assertStringIncludes(enviados[0].html, "1× Vestido Midi Linho – Tamanho: G");
});

Deno.test("e-mail mantém a variação guardada por item mesmo que outro use a opção atual", async () => {
  const atual = DOIS_TAMANHOS[0];
  const { desfecho, enviados } = await enviarComItens([
    {
      ...atual,
      product_name: "Vestido antigo",
      variacao_nome_na_compra: "Tamanho",
      variacao_valor_na_compra: "Pequeno",
    },
    atual,
  ], { variantes: VARIANTES_P_E_G });
  assertEquals(desfecho, { ok: true });
  assertStringIncludes(enviados[0].html, "1× Vestido antigo – Tamanho: Pequeno");
  assertStringIncludes(enviados[0].html, "1× Vestido Midi Linho – Tamanho: P");
});

Deno.test("a busca de variação é UMA por pedido (em lote, ids sem repetição) e só na tabela product_variants", async () => {
  const itens = [
    ...DOIS_TAMANHOS,
    // O mesmo tamanho P comprado em outra linha: o id não pode ir duas vezes.
    { product_name: "Blusa", quantity: 1, price: 50, variant_id: VARIANTE_P },
    // Item sem variação não entra na lista de ids.
    { product_name: "Cinto", quantity: 1, price: 30, variant_id: null },
  ];
  const { enviados, consultasDeVariantes } = await enviarComItens(itens, {
    variantes: VARIANTES_P_E_G,
  });
  assertEquals(enviados.length, 1);
  assertEquals(consultasDeVariantes.length, 1, "uma consulta por pedido, nunca uma por item");
  assertEquals(consultasDeVariantes[0].coluna, "id");
  assertEquals(consultasDeVariantes[0].colunas, "id, name, value");
  assertEquals(consultasDeVariantes[0].ids, [VARIANTE_P, VARIANTE_G]);
  // O item sem variação segue com o nome simples.
  assertStringIncludes(enviados[0].html, "1× Cinto");
  assertEquals(enviados[0].html.includes("Cinto –"), false);
});

for (const falha of ["erro", "lanca", "rejeita"] as const) {
  Deno.test(`busca de variação FALHA (${falha}) -> o e-mail SAI igual, com o nome simples, e o desfecho é ok:true`, async () => {
    const { desfecho, enviados, chamadas } = await enviarComItens(DOIS_TAMANHOS, {
      variantes: VARIANTES_P_E_G,
      falhaVariantes: falha,
    });
    assertEquals(desfecho, { ok: true });
    assertEquals(enviados.length, 1, "a falha da busca extra nunca pode derrubar o envio");
    assertEquals(enviados[0].html.includes("Tamanho"), false);
    assertStringIncludes(enviados[0].html, "1× Vestido Midi Linho");
    // A reserva NÃO foi devolvida: o e-mail saiu, o pedido está avisado.
    assertEquals(
      chamadas.some((c) => c.tipo === "rpc" && c.nome === "liberar_email_de_confirmacao"),
      false,
    );
  });
}

Deno.test("variação apagada/ausente da resposta -> só aquele item cai no nome simples; os demais mantêm o tamanho", async () => {
  const itens = [
    { product_name: "Vestido Midi Linho", quantity: 1, price: 100, variant_id: VARIANTE_P },
    { product_name: "Saia Antiga", quantity: 1, price: 80, variant_id: VARIANTE_APAGADA },
  ];
  const { desfecho, enviados } = await enviarComItens(itens, {
    variantes: [VARIANTES_P_E_G[0]],
  });
  assertEquals(desfecho, { ok: true });
  assertStringIncludes(enviados[0].html, "1× Vestido Midi Linho – Tamanho: P");
  assertStringIncludes(enviados[0].html, "1× Saia Antiga");
  assertEquals(enviados[0].html.includes("Saia Antiga –"), false);
});

Deno.test("pedido SEM variação (itens sem variant_id) -> nenhuma consulta extra e o texto dos itens é o de sempre", async () => {
  const { desfecho, enviados, consultasDeVariantes, chamadas } = await enviarComItens([
    { product_name: "Blusa", quantity: 2, price: 100 },
    { product_name: "Cinto", quantity: 1, price: 30, variant_id: null },
  ]);
  assertEquals(desfecho, { ok: true });
  assertEquals(consultasDeVariantes.length, 0);
  assertEquals(chamadas.some((c) => c.nome === "product_variants"), false);
  assertStringIncludes(enviados[0].html, "2× Blusa");
  assertStringIncludes(enviados[0].html, "1× Cinto");
  assertEquals(enviados[0].html.includes(" – "), false);
});

Deno.test("nome e valor da variação são texto digitado: entram ESCAPADOS no e-mail", async () => {
  const { enviados } = await enviarComItens(
    [{ product_name: "Blusa", quantity: 1, price: 100, variant_id: VARIANTE_P }],
    { variantes: [{ id: VARIANTE_P, name: "Cor", value: "<b>Azul</b> & Cia" }] },
  );
  assertEquals(enviados[0].html.includes("<b>Azul</b>"), false);
  assertStringIncludes(enviados[0].html, "Cor: &lt;b&gt;Azul&lt;/b&gt; &amp; Cia");
});

// --- falha no envio: libera a reserva ----------------------------------------

Deno.test("envio de e-mail falha -> libera a reserva (RPC 'liberar_email_de_confirmacao'), devolve envio_falhou", async () => {
  const pedido = {
    id: UUID_PEDIDO,
    customer_data: { email: "cliente@exemplo.com" },
    payment_method: "pix",
  };
  const chamadas: Chamada[] = [];
  const supabase = clienteFalso({
    pedido,
    itens: [],
    storeConfig: { store_name: "Loja Teste" },
    reservou: true,
    chamadas,
  });

  const desfecho = await enviarComprovantePedido({
    supabase: supabase as never,
    orderId: UUID_PEDIDO,
    deps: {
      resolverRemetente: async () => REMETENTE_DE_TESTE,
      enviarEmail: async () => {
        throw new Error("SMTP: envio recusado");
      },
    },
  });

  assertEquals(desfecho, { ok: false, motivo: "envio_falhou" });
  const chamadaLiberacao = chamadas.find(
    (c) => c.tipo === "rpc" && c.nome === "liberar_email_de_confirmacao",
  ) as { args: Record<string, unknown> } | undefined;
  assertEquals(
    chamadaLiberacao?.args.p_order_id,
    UUID_PEDIDO,
    "sem liberar, o pedido ficaria marcado 'já avisado' para sempre e o cliente sem comprovante nenhum",
  );
});

// --- liberar a reserva: o cliente do Supabase NAO rejeita em falha ----------------
// `rpc()` resolve com `{ error }` (nao lanca). Ignorar esse resultado deixava a
// reserva presa: toda chamada seguinte devolvia `ja_enviado` sem e-mail enviado.

/** Supabase falso com a reserva de verdade e a liberacao programavel por chamada. */
function clienteComLiberacao(
  respostasDaLiberacao: Array<
    { error: unknown } | "rejeita"
  >,
  opcoes: { erroLeituraItens?: unknown; erroNaReleituraDoPedido?: unknown } = {},
) {
  const chamadas: Chamada[] = [];
  const pedido = {
    id: UUID_PEDIDO,
    customer_data: { email: "cliente@exemplo.com" },
    confirmation_email_sent_at: null as string | null,
  };
  const opcoesDoCliente: Parameters<typeof clienteFalso>[0] = {
    pedido,
    erroLeituraItens: opcoes.erroLeituraItens,
    itens: [{ product_name: "Produto", quantity: 1, price: 10 }],
    storeConfig: { store_name: "Loja Teste" },
    chamadas,
  };
  const base = clienteFalso(opcoesDoCliente);
  const estado = { reservado: false, liberacoes: 0 };
  let leiturasDoPedido = 0;
  const supabase = {
    ...base,
    from(tabela: string) {
      if (tabela === "marketplace_orders") {
        opcoesDoCliente.erroLeituraPedido = ++leiturasDoPedido === 2
          ? opcoes.erroNaReleituraDoPedido
          : undefined;
      }
      return base.from(tabela);
    },
    rpc: async (nome: string, args: Record<string, unknown>) => {
      chamadas.push({ tipo: "rpc", nome, args });
      if (nome === "reivindicar_email_de_confirmacao") {
        const ganhou = !estado.reservado;
        estado.reservado = true;
        if (ganhou) pedido.confirmation_email_sent_at = "2026-11-17T10:00:00Z";
        return { data: ganhou, error: null };
      }
      if (nome === "liberar_email_de_confirmacao") {
        const resposta = respostasDaLiberacao[estado.liberacoes] ?? { error: null };
        estado.liberacoes++;
        if (resposta === "rejeita") throw new Error("fake: rede caiu");
        if (!resposta.error) {
          estado.reservado = false;
          pedido.confirmation_email_sent_at = null;
        }
        return { data: null, error: resposta.error };
      }
      return { data: null, error: null };
    },
  };
  return { supabase, estado, chamadas };
}

const enviarCom = (
  supabase: unknown,
  enviarEmail: () => Promise<void>,
) =>
  enviarComprovantePedido({
    supabase: supabase as never,
    orderId: UUID_PEDIDO,
    deps: { resolverRemetente: async () => REMETENTE_DE_TESTE, enviarEmail },
  });
const FALHA_DE_REDE = { message: "connection reset" };

Deno.test("falha na releitura do pedido libera a reserva, e a próxima tentativa envia", async () => {
  const { supabase, chamadas } = clienteComLiberacao([], {
    erroNaReleituraDoPedido: FALHA_DE_REDE,
  });
  let envios = 0;
  const enviar = async () => {
    envios++;
  };

  assertEquals(await enviarCom(supabase, enviar), { ok: false, motivo: "envio_falhou" });
  assertEquals(envios, 0);
  assertEquals(chamadas.filter((c) => c.tipo === "rpc"), [
    { tipo: "rpc", nome: "reivindicar_email_de_confirmacao", args: { p_order_id: UUID_PEDIDO } },
    { tipo: "rpc", nome: "liberar_email_de_confirmacao", args: { p_order_id: UUID_PEDIDO } },
  ]);

  assertEquals(await enviarCom(supabase, enviar), { ok: true });
  assertEquals(envios, 1);
});

Deno.test("liberar a reserva devolve { error } (leitura dos itens falhou) -> tenta UMA vez mais, e a reserva volta", async () => {
  const { supabase, estado } = clienteComLiberacao(
    [{ error: FALHA_DE_REDE }],
    { erroLeituraItens: { message: "boom" } },
  );
  const enviar = async () => {};

  assertEquals(await enviarCom(supabase, enviar), { ok: false, motivo: "envio_falhou" });
  assertEquals(estado.liberacoes, 2);
  assertEquals(estado.reservado, false, "reserva presa = proximas chamadas dariam ja_enviado sem e-mail");
});

Deno.test("liberar a reserva devolve { error } (SMTP recusou) -> tenta UMA vez mais, e a proxima chamada ainda pode enviar", async () => {
  const { supabase, estado } = clienteComLiberacao([{ error: FALHA_DE_REDE }]);
  let envios = 0;
  const recusa = async () => { throw new Error("SMTP: recusado"); };
  const aceita = async () => { envios++; };

  assertEquals(await enviarCom(supabase, recusa), { ok: false, motivo: "envio_falhou" });
  assertEquals(estado.liberacoes, 2);
  assertEquals(estado.reservado, false);
  assertEquals(await enviarCom(supabase, aceita), { ok: true });
  assertEquals(envios, 1);
});

Deno.test("liberar a reserva falha nas DUAS tentativas -> para por ali (sem laco), registra e devolve envio_falhou", async () => {
  const { supabase, estado } = clienteComLiberacao([
    { error: FALHA_DE_REDE },
    { error: FALHA_DE_REDE },
    { error: FALHA_DE_REDE },
  ]);
  const recusa = async () => { throw new Error("SMTP: recusado"); };
  const registros: unknown[][] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => { registros.push(args); };
  try {
    assertEquals(await enviarCom(supabase, recusa), { ok: false, motivo: "envio_falhou" });
  } finally {
    console.error = original;
  }
  assertEquals(estado.liberacoes, 2, "uma nova tentativa, nao um laco");
  assertEquals(
    registros.some((r) => String(r[0]).includes("liberar reserva falhou")),
    true,
    "a reserva presa precisa aparecer no log",
  );
});

Deno.test("liberar a reserva LANCA excecao -> nao derruba o desfecho e tambem tenta uma vez mais", async () => {
  const { supabase, estado } = clienteComLiberacao(["rejeita"]);
  const recusa = async () => { throw new Error("SMTP: recusado"); };
  const original = console.error;
  console.error = () => {};
  try {
    assertEquals(await enviarCom(supabase, recusa), { ok: false, motivo: "envio_falhou" });
  } finally {
    console.error = original;
  }
  assertEquals(estado.liberacoes, 2);
  assertEquals(estado.reservado, false);
});

Deno.test("liberar a reserva funciona de primeira -> UMA chamada so (a nova tentativa nao e' automatica)", async () => {
  const { supabase, estado } = clienteComLiberacao([{ error: null }]);
  const recusa = async () => { throw new Error("SMTP: recusado"); };
  assertEquals(await enviarCom(supabase, recusa), { ok: false, motivo: "envio_falhou" });
  assertEquals(estado.liberacoes, 1);
  assertEquals(estado.reservado, false);
});

// 26/09/2026 — cartão pelo app: o comprovante diz a forma que o cliente usou
// de fato (metodo_online), não "PIX pelo site" para todo pedido online.
Deno.test("cartão de crédito pelo app -> o comprovante diz cartão, nunca PIX", async () => {
  const pedido = {
    id: UUID_PEDIDO,
    customer_data: { email: "cliente@exemplo.com" },
    subtotal: 100,
    total: 100,
    payment_method: "online",
    metodo_online: "credito",
    payment_status: "pago",
  };
  const chamadasEnvio: Array<{ para: string; assunto: string; html: string }> = [];
  const supabase = clienteFalso({
    pedido,
    itens: [{ product_name: "Blusa", quantity: 1, price: 100 }],
    storeConfig: { store_name: "Loja Teste" },
    reservou: true,
  });
  const desfecho = await enviarComprovantePedido({
    supabase: supabase as never,
    orderId: UUID_PEDIDO,
    deps: {
      resolverRemetente: async () => REMETENTE_DE_TESTE,
      enviarEmail: async (args) => {
        chamadasEnvio.push(args);
      },
    },
  });
  assertEquals(desfecho, { ok: true });
  assertStringIncludes(chamadasEnvio[0].html, "Cartão de crédito pelo site");
  assertEquals(chamadasEnvio[0].html.includes("PIX pelo site"), false);
});

// --- o remetente resolvido (e-mail da loja no painel, 14/10/2026) -----------

Deno.test("o remetente resolvido sai da `resolverRemetente` com o MESMO supabase, e e' ELE que chega ao envio", async () => {
  const supabase = clienteFalso({
    pedido: {
      id: UUID_PEDIDO,
      customer_data: { email: "cliente@exemplo.com" },
      subtotal: 100,
      total: 100,
      payment_method: "pix",
      payment_status: "aguardando",
    },
    itens: [{ product_name: "Blusa", quantity: 1, price: 100 }],
    reservou: true,
  });
  const doPainel = { ...REMETENTE_DE_TESTE, origem: "painel", usuario: "painel@gmail.com" };
  const recebidoPeloResolvedor: unknown[] = [];
  const recebidoPeloEnvio: unknown[] = [];

  const desfecho = await enviarComprovantePedido({
    supabase: supabase as never,
    orderId: UUID_PEDIDO,
    deps: {
      resolverRemetente: async (cliente: unknown) => {
        recebidoPeloResolvedor.push(cliente);
        return doPainel;
      },
      enviarEmail: async (_mensagem: unknown, remetente: unknown) => {
        recebidoPeloEnvio.push(remetente);
      },
    },
  });

  assertEquals(desfecho, { ok: true });
  assertEquals(recebidoPeloResolvedor, [supabase]);
  assertEquals(recebidoPeloEnvio, [doPainel]);
});

Deno.test("resolvedor REAL sem remetente nenhum (sem cofre e sem SMTP no ambiente) -> sem_remetente, e NADA e' lido nem reservado", async () => {
  const guardados = ["SMTP_USER", "SMTP_PASSWORD", "MP_CHAVES_ENCRYPTION_KEY"].map(
    (nome) => [nome, Deno.env.get(nome)] as const,
  );
  for (const [nome] of guardados) Deno.env.delete(nome);
  try {
    const chamadas: Chamada[] = [];
    const desfecho = await enviarComprovantePedido({
      supabase: clienteFalso({ chamadas }) as never,
      orderId: UUID_PEDIDO,
    });
    assertEquals(desfecho, { ok: false, motivo: "sem_remetente" });
    assertEquals(chamadas.length, 0);
  } finally {
    for (const [nome, valor] of guardados) {
      if (valor === undefined) Deno.env.delete(nome);
      else Deno.env.set(nome, valor);
    }
  }
});

// --- O ENDEREÇO DA COMPRA (migration 20261229): o e-mail mostra o da COMPRA ---
//
// Antes da migration 20261229 o pedido de quem tem conta só guardava o ponteiro
// (`address_id`); a migration passou a gravar também uma CÓPIA em
// `customer_data.address` (objeto, 8 chaves). O comprovante lia a linha ATUAL de
// `user_addresses` e, se ela tinha sido apagada, caía na raiz de `customer_data`,
// onde `pegar("street", "address")` transformava o OBJETO da cópia em texto:
// "[object Object] · 38500100". Agora ele PREFERE a cópia (como o mapper do
// front, a etiqueta e o antifraude), depois a linha da conta, depois o formato
// antigo — e nunca converte objeto em texto.

const COPIA_DA_COMPRA = {
  cep: "38600-123",
  street: "Rua das Acácias",
  number: "120",
  complement: "Apto 301",
  neighborhood: "Jardim Primavera",
  city: "Paracatu",
  state: "MG",
};
const LINHA_EDITADA_DEPOIS = {
  street: "Avenida Nova Demais",
  number: "999",
  complement: null,
  neighborhood: "Bairro Que Nao Existia",
  city: "Outra Cidade",
  state: "SP",
  cep: "01310-100",
};

async function htmlComEndereco(args: {
  customerData: Record<string, unknown>;
  addressId?: string | null;
  linhaDaConta?: Record<string, unknown> | null;
  erroLeituraEndereco?: unknown;
  chamadas?: Chamada[];
}): Promise<string> {
  const chamadasEnvio: Array<{ para: string; assunto: string; html: string }> = [];
  const supabase = clienteFalso({
    pedido: {
      id: UUID_PEDIDO,
      customer_data: { email: "cliente@exemplo.com", ...args.customerData },
      address_id: args.addressId ?? null,
      subtotal: 100,
      shipping: 0,
      total: 100,
      payment_method: "cash",
      payment_status: null,
    },
    itens: [{ product_name: "Blusa", quantity: 1, price: 100 }],
    storeConfig: { store_name: "Loja Teste" },
    endereco: args.linhaDaConta ?? null,
    erroLeituraEndereco: args.erroLeituraEndereco,
    chamadas: args.chamadas,
    reservou: true,
  });
  const desfecho = await enviarComprovantePedido({
    supabase: supabase as never,
    orderId: UUID_PEDIDO,
    deps: {
      resolverRemetente: async () => REMETENTE_DE_TESTE,
      enviarEmail: async (args) => {
        chamadasEnvio.push(args);
      },
    },
  });
  assertEquals(desfecho, { ok: true });
  return chamadasEnvio[0].html;
}

Deno.test("leitura do endereço falha sem cópia -> não envia, devolve a reserva e a nova tentativa inclui o endereço", async () => {
  const chamadas: Chamada[] = [];
  const opcoes = {
    pedido: {
      id: UUID_PEDIDO,
      customer_data: { email: "cliente@exemplo.com" },
      address_id: "addr-1",
    },
    endereco: null as Record<string, unknown> | null,
    erroLeituraEndereco: { message: "connection reset" } as unknown,
    chamadas,
  };
  const cliente = clienteFalso(opcoes);
  let reservado = false;
  const enviados: Array<{ html: string }> = [];
  const supabase = {
    ...cliente,
    rpc: async (nome: string, args: Record<string, unknown>) => {
      const resultado = await cliente.rpc(nome, args);
      if (nome === "reivindicar_email_de_confirmacao") {
        const ganhou = !reservado;
        reservado = true;
        return { data: ganhou, error: null };
      }
      if (nome === "liberar_email_de_confirmacao") reservado = false;
      return resultado;
    },
  };
  const enviar = () => enviarComprovantePedido({
    supabase: supabase as never,
    orderId: UUID_PEDIDO,
    deps: {
      resolverRemetente: async () => REMETENTE_DE_TESTE,
      enviarEmail: async (args) => { enviados.push(args); },
    },
  });

  assertEquals(await enviar(), { ok: false, motivo: "envio_falhou" });
  assertEquals(enviados.length, 0);
  assertEquals(reservado, false);
  assertEquals(chamadas.at(-1), {
    tipo: "rpc", nome: "liberar_email_de_confirmacao", args: { p_order_id: UUID_PEDIDO },
  });

  opcoes.erroLeituraEndereco = null;
  opcoes.endereco = LINHA_EDITADA_DEPOIS;
  assertEquals(await enviar(), { ok: true });
  assertEquals(enviados.length, 1);
  assertStringIncludes(enviados[0].html, "Avenida Nova Demais, 999");
  assertEquals(reservado, true);
});

Deno.test("leitura do endereço falha COM cópia -> envia com o endereço da compra, sem devolver a reserva", async () => {
  const chamadas: Chamada[] = [];
  const html = await htmlComEndereco({
    customerData: { address: COPIA_DA_COMPRA },
    addressId: "addr-1",
    erroLeituraEndereco: { message: "connection reset" },
    chamadas,
  });
  assertStringIncludes(html, "Rua das Acácias, 120");
  assertEquals(chamadas.some((c) => c.nome === "user_addresses"), true);
  assertEquals(chamadas.some((c) => c.nome === "liberar_email_de_confirmacao"), false);
});

Deno.test("sem address_id -> não consulta endereço da conta nem bloqueia o envio", async () => {
  const chamadas: Chamada[] = [];
  await htmlComEndereco({
    customerData: {},
    erroLeituraEndereco: { message: "connection reset" },
    chamadas,
  });
  assertEquals(chamadas.some((c) => c.nome === "user_addresses"), false);
  assertEquals(chamadas.some((c) => c.nome === "liberar_email_de_confirmacao"), false);
});

Deno.test("endereço da conta APAGADO depois da compra + cópia no pedido -> o e-mail mostra rua, número e bairro certos (nunca '[object Object]')", async () => {
  const html = await htmlComEndereco({
    customerData: { address: COPIA_DA_COMPRA, destination_cep: "38600123" },
    addressId: "addr-apagado",
    linhaDaConta: null, // ON DELETE SET NULL no pedido, ou a linha some do select
  });
  assertStringIncludes(html, "Rua das Acácias, 120");
  assertStringIncludes(html, "Apto 301");
  assertStringIncludes(html, "Jardim Primavera");
  assertStringIncludes(html, "Paracatu - MG");
  assertStringIncludes(html, "38600-123");
  assertEquals(html.includes("[object Object]"), false);
});

Deno.test("endereço da conta EDITADO depois da compra -> o e-mail mostra o da COMPRA (a cópia), não o da linha atual", async () => {
  const html = await htmlComEndereco({
    customerData: { address: COPIA_DA_COMPRA },
    addressId: "addr-1",
    linhaDaConta: LINHA_EDITADA_DEPOIS,
  });
  assertStringIncludes(html, "Rua das Acácias, 120");
  assertEquals(html.includes("Avenida Nova Demais"), false);
  assertEquals(html.includes("Bairro Que Nao Existia"), false);
  assertEquals(html.includes("[object Object]"), false);
});

Deno.test("pedido ANTIGO (sem cópia) de quem tem conta -> segue lendo a linha atual de user_addresses, igual a antes", async () => {
  const chamadas: Chamada[] = [];
  const html = await htmlComEndereco({
    customerData: { address: null },
    addressId: "addr-1",
    linhaDaConta: LINHA_EDITADA_DEPOIS,
    chamadas,
  });
  assertStringIncludes(html, "Avenida Nova Demais, 999");
  assertStringIncludes(html, "Outra Cidade - SP");
  assertEquals(html.includes("[object Object]"), false);
  assertEquals(
    chamadas.some((c) => c.tipo === "from" && c.nome === "user_addresses"),
    true,
    "sem cópia, a linha da conta é consultada",
  );
});

Deno.test("pedido ANTIGO (sem cópia) com a linha da conta apagada -> cai no formato antigo da raiz de customer_data, igual a antes", async () => {
  const html = await htmlComEndereco({
    customerData: {
      address: "Rua Antiga do Convidado",
      number: "55",
      neighborhood: "Centro Velho",
      destination_cep: "38500100",
    },
    addressId: "addr-apagado",
    linhaDaConta: null,
  });
  assertStringIncludes(html, "Rua Antiga do Convidado, 55");
  assertStringIncludes(html, "Centro Velho");
  assertStringIncludes(html, "38500100");
  assertEquals(html.includes("[object Object]"), false);
});

Deno.test("CONVIDADO (cópia em customer_data.address, sem address_id) -> o e-mail mostra a rua em vez de '[object Object]'", async () => {
  const chamadas: Chamada[] = [];
  const html = await htmlComEndereco({
    customerData: { address: COPIA_DA_COMPRA, destination_cep: "38600123" },
    addressId: null,
    chamadas,
  });
  assertStringIncludes(html, "Rua das Acácias, 120");
  assertStringIncludes(html, "Jardim Primavera");
  assertEquals(html.includes("[object Object]"), false);
  assertEquals(
    chamadas.some((c) => c.tipo === "from" && c.nome === "user_addresses"),
    false,
    "sem address_id nenhuma linha de conta é lida",
  );
});

Deno.test("objeto em customer_data.address que NÃO serve (vazio, sem nenhuma chave de endereço) + nada mais -> sem endereço, e NUNCA vira texto", async () => {
  const html = await htmlComEndereco({
    customerData: { address: {}, destination_cep: "38500100" },
    addressId: null,
  });
  assertEquals(html.includes("[object Object]"), false);
  assertStringIncludes(html, "38500100");
  const html2 = await htmlComEndereco({
    customerData: { address: { foo: { bar: 1 } } },
    addressId: "addr-apagado",
    linhaDaConta: null,
  });
  assertEquals(html2.includes("[object Object]"), false);
});

Deno.test("cópia inutilizável + linha da conta existente -> a linha da conta ainda socorre (a cópia só vale quando tem endereço)", async () => {
  const html = await htmlComEndereco({
    customerData: { address: {} },
    addressId: "addr-1",
    linhaDaConta: LINHA_EDITADA_DEPOIS,
  });
  assertStringIncludes(html, "Avenida Nova Demais, 999");
});

Deno.test("fonteDoEnderecoDoComprovante: preferência cópia > linha da conta > raiz; da raiz só entram valores simples (texto/número)", () => {
  assertEquals(
    fonteDoEnderecoDoComprovante({ address: COPIA_DA_COMPRA }, LINHA_EDITADA_DEPOIS),
    COPIA_DA_COMPRA,
  );
  assertEquals(
    fonteDoEnderecoDoComprovante({ address: null }, LINHA_EDITADA_DEPOIS),
    LINHA_EDITADA_DEPOIS,
  );
  assertEquals(
    fonteDoEnderecoDoComprovante(
      { address: ["lista", "nao", "e", "copia"], number: "5", ok: true, nested: { a: 1 } },
      null,
    ),
    { number: "5" },
  );
  assertEquals(fonteDoEnderecoDoComprovante(null, null), null);
  assertEquals(fonteDoEnderecoDoComprovante({}, null), null);
});

// --- a consulta do e-mail da CONTA falha: não é "sem e-mail" (r57-g) ----------
//
// O pedido de quem tem conta nasce sem e-mail dentro dele; o e-mail mora na
// conta. Antes, um erro passageiro de `getUserById` (só `data` era lido) virava
// `sem_destinatario` + o aviso FALSO "sem e-mail de cliente", e o reenvio do
// aviso do Mercado Pago não recupera (o banco já responde 'ja_pago').

const PEDIDO_DE_QUEM_TEM_CONTA = {
  id: UUID_PEDIDO,
  user_id: "11111111-2222-4333-8444-555555555555",
  customer_data: {},
  subtotal: 100,
  total: 100,
  payment_method: "online",
  payment_status: "pago",
};

async function comprovanteComConta(getUserById: (id: string) => Promise<{ data: unknown; error: unknown }>) {
  const chamadas: Chamada[] = [];
  const envios: Array<{ para: string }> = [];
  let consultasDaConta = 0;
  const supabase = clienteFalso({
    pedido: PEDIDO_DE_QUEM_TEM_CONTA,
    itens: [{ product_name: "Blusa", quantity: 1, price: 100 }],
    reservou: true,
    chamadas,
    getUserById: (id) => {
      consultasDaConta++;
      return getUserById(id);
    },
  });
  const avisos: string[] = [];
  const erros: string[] = [];
  const avisoOriginal = console.warn;
  const erroOriginal = console.error;
  console.warn = (...a: unknown[]) => void avisos.push(a.join(" "));
  console.error = (...a: unknown[]) => void erros.push(a.join(" "));
  let desfecho;
  try {
    desfecho = await enviarComprovantePedido({
      supabase: supabase as never,
      orderId: UUID_PEDIDO,
      deps: {
        resolverRemetente: async () => REMETENTE_DE_TESTE,
        enviarEmail: async (args) => {
          envios.push({ para: args.para });
        },
      },
    });
  } finally {
    console.warn = avisoOriginal;
    console.error = erroOriginal;
  }
  const reservas = chamadas.filter((c) => c.tipo === "rpc" && c.nome === "reivindicar_email_de_confirmacao").length;
  return { desfecho, envios, reservas, consultasDaConta, avisos, erros };
}

Deno.test("conta: a consulta do e-mail falha (500) nas duas tentativas -> envio_falhou, sem reservar, sem enviar e sem dizer 'sem e-mail'", async () => {
  const r = await comprovanteComConta(async () => ({ data: { user: null }, error: { status: 500 } }));
  assertEquals(r.desfecho, { ok: false, motivo: "envio_falhou" });
  assertEquals(r.reservas, 0, "a reserva continua livre para o botão de reenvio");
  assertEquals(r.envios.length, 0);
  assertEquals(r.consultasDaConta, 2);
  assertEquals(r.avisos.some((l) => l.includes("sem e-mail")), false, "o aviso falso 'sem e-mail de cliente' não pode sair");
  assertEquals(r.erros.some((l) => l.includes("500")), true, "o log diz o status da falha, sem dado pessoal");
});

Deno.test("conta: a consulta LANÇA exceção nas duas tentativas -> envio_falhou (nunca sem_destinatario, nunca lança)", async () => {
  const r = await comprovanteComConta(async () => {
    throw new Error("fetch failed");
  });
  assertEquals(r.desfecho, { ok: false, motivo: "envio_falhou" });
  assertEquals(r.reservas, 0);
  assertEquals(r.envios.length, 0);
  assertEquals(r.consultasDaConta, 2);
});

Deno.test("conta: falha na 1a tentativa e acerto na 2a -> o comprovante sai UMA vez, para o e-mail da conta", async () => {
  let n = 0;
  const r = await comprovanteComConta(async () => {
    n++;
    return n === 1
      ? { data: { user: null }, error: { status: 503 } }
      : { data: { user: { email: "dona@exemplo.com" } }, error: null };
  });
  assertEquals(r.desfecho, { ok: true });
  assertEquals(r.consultasDaConta, 2);
  assertEquals(r.reservas, 1);
  assertEquals(r.envios, [{ para: "dona@exemplo.com" }]);
});

Deno.test("conta: acerto de primeira -> UMA consulta, UMA reserva, UM envio (a nova tentativa não é automática)", async () => {
  const r = await comprovanteComConta(async () => ({ data: { user: { email: "dona@exemplo.com" } }, error: null }));
  assertEquals(r.desfecho, { ok: true });
  assertEquals(r.consultasDaConta, 1);
  assertEquals(r.reservas, 1);
  assertEquals(r.envios, [{ para: "dona@exemplo.com" }]);
});

for (const [rotulo, erro] of [
  ["status 404", { status: 404 }],
  ["code user_not_found", { code: "user_not_found", status: 400 }],
] as const) {
  Deno.test(`conta: usuário que NÃO existe (${rotulo}) segue sendo sem_destinatario, sem repetir a consulta e sem gastar a reserva`, async () => {
    const r = await comprovanteComConta(async () => ({ data: { user: null }, error: erro }));
    assertEquals(r.desfecho, { ok: false, motivo: "sem_destinatario" });
    assertEquals(r.consultasDaConta, 1);
    assertEquals(r.reservas, 0);
    assertEquals(r.envios.length, 0);
  });
}

Deno.test("conta: pedido que já traz o e-mail dentro NÃO consulta a conta", async () => {
  const chamadas: Chamada[] = [];
  let consultas = 0;
  const supabase = clienteFalso({
    pedido: { ...PEDIDO_DE_QUEM_TEM_CONTA, customer_data: { email: "no-pedido@exemplo.com" } },
    itens: [{ product_name: "Blusa", quantity: 1, price: 100 }],
    reservou: true,
    chamadas,
    getUserById: async () => {
      consultas++;
      return { data: { user: null }, error: { status: 500 } };
    },
  });
  const desfecho = await enviarComprovantePedido({
    supabase: supabase as never,
    orderId: UUID_PEDIDO,
    deps: { resolverRemetente: async () => REMETENTE_DE_TESTE, enviarEmail: async () => {} },
  });
  assertEquals(desfecho, { ok: true });
  assertEquals(consultas, 0);
});

// --- prazo TOTAL do envio (r59-f) ----------------------------------------------
//
// O envio do comprovante ia ao SMTP sem prazo. Um servidor que aceita a conexão e
// para de responder prendia o webhook do Mercado Pago e o laço do cron até o teto
// do nodemailer (minutos), e, se a plataforma matasse a função no meio, a reserva
// gravada ANTES do envio nunca voltava: a cliente ficava sem comprovante e o botão
// do lojista só dizia "já enviado". O prazo faz o envio estourar sozinho, cair no
// `catch` e devolver a reserva.

/** SMTP falso que RESPEITA o prazo, como o real (`smtp.ts`): sem `prazoFinalMs`
 * ele "demora" além do que o teste espera e termina bem, para o defeito aparecer
 * como desfecho errado, não como teste pendurado. */
function smtpQueEstouraNoPrazo(registro: { chamadas: number; semPrazo: boolean }) {
  return async (_mensagem: unknown, _remetente: unknown, deps?: { prazoFinalMs?: number }) => {
    registro.chamadas++;
    if (deps?.prazoFinalMs === undefined) {
      registro.semPrazo = true;
      await new Promise((r) => setTimeout(r, 400));
      return { origem: "ambiente" };
    }
    await new Promise((r) => setTimeout(r, Math.max(0, deps.prazoFinalMs! - performance.now())));
    throw Object.assign(new Error("SMTP: envio recusado (ETIMEDOUT)"), { code: "ETIMEDOUT" });
  };
}

Deno.test("prazo: o envio do comprovante leva um prazo TOTAL (prazoFinalMs) dentro do orçamento, nunca sem teto", async () => {
  const { supabase } = clienteComLiberacao([]);
  let prazo: unknown = "ausente";
  const antes = performance.now();
  const desfecho = await enviarComprovantePedido({
    supabase: supabase as never,
    orderId: UUID_PEDIDO,
    deps: {
      resolverRemetente: async () => REMETENTE_DE_TESTE,
      enviarEmail: async (_m, _r, deps) => {
        prazo = deps?.prazoFinalMs;
        return { origem: "ambiente" };
      },
    },
  });
  assertEquals(desfecho, { ok: true });
  assertEquals(typeof prazo, "number", "sem prazoFinalMs o nodemailer espera até 10 min");
  assertEquals((prazo as number) > antes, true);
  assertEquals((prazo as number) <= performance.now() + ORCAMENTO_DO_ENVIO_MS, true);
});

Deno.test("prazo: SMTP que trava estoura no prazo -> envio_falhou, a reserva VOLTA, o reenvio manda UM e-mail e a seguinte já não manda", async () => {
  const { supabase, estado } = clienteComLiberacao([]);
  const travado = { chamadas: 0, semPrazo: false };
  const entregues: unknown[] = [];
  const original = console.error;
  console.error = () => {};
  const inicio = performance.now();
  let primeira;
  try {
    primeira = await enviarComprovantePedido({
      supabase: supabase as never,
      orderId: UUID_PEDIDO,
      deps: {
        resolverRemetente: async () => REMETENTE_DE_TESTE,
        enviarEmail: smtpQueEstouraNoPrazo(travado),
        orcamentoDoEnvioMs: 40,
      },
    });
  } finally {
    console.error = original;
  }
  assertEquals(travado.semPrazo, false, "o envio foi chamado sem prazo");
  assertEquals(primeira, { ok: false, motivo: "envio_falhou" });
  assertEquals(performance.now() - inicio < 300, true, "o envio não pode esperar além do orçamento");
  assertEquals(estado.liberacoes, 1);
  assertEquals(estado.reservado, false, "reserva presa = a cliente nunca recebe e o botão do lojista diz 'já enviado'");

  // Reenvio (botão do lojista / nova entrega): a reserva está livre e SAI um e-mail.
  const reenviar = () =>
    enviarComprovantePedido({
      supabase: supabase as never,
      orderId: UUID_PEDIDO,
      deps: {
        resolverRemetente: async () => REMETENTE_DE_TESTE,
        enviarEmail: async (m) => {
          entregues.push(m);
          return { origem: "ambiente" };
        },
      },
    });
  assertEquals(await reenviar(), { ok: true });
  assertEquals(entregues.length, 1);
  // O primeiro (agora) chegou: a reserva fica gasta e nenhum outro e-mail sai.
  assertEquals(await reenviar(), { ok: false, motivo: "ja_enviado" });
  assertEquals(entregues.length, 1, "dois e-mails para a mesma compra");
});

// --- "Quem vai receber": o e-mail diz para quem a entrega vai ---------------
//
// A cliente que compra para outra pessoa digita "Quem vai receber" no endereco;
// o pedido guarda o nome em `customer_data.address.recipient_name` (migration
// 20261399997000). A ficha, o recibo e a etiqueta ja o mostravam; o e-mail de
// confirmacao nao, e quem comprou nao conseguia conferir para quem a entrega
// vai. A linha "Recebe: X" so entra quando o nome diz algo que o comprador
// ainda nao disse (a mesma regra de `quemVaiReceberSeForOutro` no front).

const ENDERECO_COM_QUEM_RECEBE = (recebe: unknown) => ({
  street: "Rua das Acácias",
  number: "120",
  city: "Paracatu",
  state: "MG",
  cep: "38600-123",
  recipient_name: recebe,
});

Deno.test("e-mail de ENTREGA para outra pessoa -> o bloco 'Entrega em' traz 'Recebe: <nome>'", async () => {
  const html = await htmlDoComprovante("cash", "online", {
    customer_name: "Maria Souza",
    customer_data: {
      email: "cliente@exemplo.com",
      address: ENDERECO_COM_QUEM_RECEBE("Ana Presente"),
    },
  });
  assertStringIncludes(html, "Entrega em");
  assertStringIncludes(html, "Recebe: Ana Presente");
  assertStringIncludes(html, "Rua das Acácias, 120");
});

Deno.test("e-mail de entrega: o mesmo nome do comprador (sem caixa/acento/espaço repetido) NÃO ganha a linha", async () => {
  for (const recebe of ["Maria Souza", "  maria   SOUZA ", "MÁRIA souza", "", "   ", null, 42]) {
    const html = await htmlDoComprovante("cash", "online", {
      customer_name: "Maria Souza",
      customer_data: {
        email: "cliente@exemplo.com",
        address: ENDERECO_COM_QUEM_RECEBE(recebe),
      },
    });
    assertEquals(html.includes("Recebe:"), false, `recebe=${JSON.stringify(recebe)}`);
    assertStringIncludes(html, "Entrega em");
  }
});

Deno.test("e-mail de entrega: 'Souza' e 'Sousa' são pessoas diferentes -> ganha a linha", async () => {
  const html = await htmlDoComprovante("cash", "online", {
    customer_name: "Maria Souza",
    customer_data: {
      email: "cliente@exemplo.com",
      address: ENDERECO_COM_QUEM_RECEBE("Maria Sousa"),
    },
  });
  assertStringIncludes(html, "Recebe: Maria Sousa");
});

Deno.test("e-mail de entrega: o nome de quem recebe é texto digitado e entra ESCAPADO", async () => {
  const html = await htmlDoComprovante("cash", "online", {
    customer_name: "Maria Souza",
    customer_data: {
      email: "cliente@exemplo.com",
      address: ENDERECO_COM_QUEM_RECEBE("<b>Ana</b> & Cia"),
    },
  });
  assertStringIncludes(html, "Recebe: &lt;b&gt;Ana&lt;/b&gt; &amp; Cia");
  assertEquals(html.includes("<b>Ana</b>"), false);
});

Deno.test("e-mail de RETIRADA na loja e de BALCÃO nunca ganham 'Recebe:' (ninguém recebe em casa)", async () => {
  const retirada = await htmlDoComprovante("cash", "online", {
    customer_name: "Maria Souza",
    customer_data: {
      email: "cliente@exemplo.com",
      shipping_option_id: "store-pickup",
      address: ENDERECO_COM_QUEM_RECEBE("Ana Presente"),
    },
  });
  assertStringIncludes(retirada, "Retirada na loja");
  assertEquals(retirada.includes("Recebe:"), false);

  const balcao = await htmlDoComprovante("cash", "presencial", {
    customer_name: "Maria Souza",
    customer_data: {
      email: "cliente@exemplo.com",
      address: ENDERECO_COM_QUEM_RECEBE("Ana Presente"),
    },
  });
  assertStringIncludes(balcao, "Compra na loja");
  assertEquals(balcao.includes("Recebe:"), false);
});

Deno.test("e-mail de entrega para outra pessoa sem nome do comprador no pedido -> ainda diz quem recebe", async () => {
  const html = await htmlDoComprovante("cash", "online", {
    customer_data: {
      email: "cliente@exemplo.com",
      address: ENDERECO_COM_QUEM_RECEBE("Ana Presente"),
    },
  });
  assertStringIncludes(html, "Recebe: Ana Presente");
});

// O front compara o destinatario com `customer_name || customer_data.name ||
// "Cliente"` (mappers.ts); o e-mail usa o mesmo nome, senao pedido com
// `customer_name` vazio mostraria "Recebe:" com o proprio comprador.
Deno.test("e-mail de entrega: customer_name vazio e customer_data.name igual ao destinatário -> NÃO ganha a linha", async () => {
  const html = await htmlDoComprovante("cash", "online", {
    customer_name: "",
    customer_data: {
      email: "cliente@exemplo.com",
      name: "Ana Presente",
      address: ENDERECO_COM_QUEM_RECEBE("ana  PRESENTE"),
    },
  });
  assertEquals(html.includes("Recebe:"), false);
  assertStringIncludes(html, "Entrega em");
});

Deno.test("e-mail de entrega: customer_name vazio e customer_data.name DIFERENTE do destinatário -> ganha a linha", async () => {
  const html = await htmlDoComprovante("cash", "online", {
    customer_name: null,
    customer_data: {
      email: "cliente@exemplo.com",
      name: "Maria Souza",
      address: ENDERECO_COM_QUEM_RECEBE("Ana Presente"),
    },
  });
  assertStringIncludes(html, "Recebe: Ana Presente");
});

Deno.test("e-mail de entrega: espaço duplo no nome do COMPRADOR não vira pessoa diferente", async () => {
  const html = await htmlDoComprovante("cash", "online", {
    customer_name: "Maria  Souza",
    customer_data: {
      email: "cliente@exemplo.com",
      address: ENDERECO_COM_QUEM_RECEBE("maria souza"),
    },
  });
  assertEquals(html.includes("Recebe:"), false);
});

// --- Aviso de aceite: a visitante lê que a loja tem prazo para aceitar -------
//
// O banco cancela em 72 h o pedido de VISITANTE, fora do online, ainda
// "pending" e sem pagamento marcado (`expirar_pedidos_vencidos`, migration
// 20261681000000), e em 7 dias o de CONTA criado a partir do início da regra e
// sem cobrança vinculada (migration 20261703000000). Só quem está num desses
// casos lê o prazo. As frases são as MESMAS da tela "Pedido recebido!"
// (`src/lib/aviso-de-aceite-da-visitante.ts`).

const FRASE_DO_ACEITE = "A loja tem até 3 dias para aceitar o pedido; sem aceite, ele é cancelado.";

function htmlDoAceite(
  pedido: Record<string, unknown> = {},
  extra: { canal?: string; aguardandoPagamento?: boolean } = {},
): string {
  return htmlDoPedido({
    pedido: {
      id: UUID_PEDIDO,
      user_id: null,
      status: "pending",
      payment_method: "cash",
      payment_status: null,
      ...pedido,
    },
    itens: [],
    endereco: "",
    nomeDaLoja: "Loja Teste",
    aguardandoPagamento: extra.aguardandoPagamento ?? false,
    canal: extra.canal ?? "online",
  });
}

Deno.test("aceite: a frase do e-mail é a da tela e o '3 dias' é o prazo que o banco usa", () => {
  assertEquals(AVISO_DE_ACEITE_DA_VISITANTE, FRASE_DO_ACEITE);
  assertEquals(PRAZO_DO_VISITANTE_MS, 3 * 24 * 60 * 60 * 1000);
});

Deno.test("aceite: visitante, na entrega, pedido pendente sem pagamento marcado -> lê o prazo", () => {
  assertStringIncludes(htmlDoAceite(), FRASE_DO_ACEITE);
});

Deno.test("aceite: o prazo vale também para a retirada da visitante", () => {
  assertStringIncludes(
    htmlDoAceite({ customer_data: { shipping_option_id: "store-pickup" } }),
    FRASE_DO_ACEITE,
  );
});

const FRASE_DA_CONTA = "A loja tem até 7 dias para aceitar o pedido; sem aceite, ele é cancelado.";
const DE_CONTA = { user_id: "u-1", created_at: "2026-12-15T13:00:00+00:00", gateway_payment_id: null };

Deno.test("aceite da conta: a frase é a da tela e o '7 dias' é o prazo que o banco usa", () => {
  assertEquals(AVISO_DE_ACEITE_DA_CONTA, FRASE_DA_CONTA);
  assertEquals(PRAZO_DA_CONTA_MS, 7 * 24 * 60 * 60 * 1000);
});

for (
  const [nome, pedido] of [
    ["na entrega", {}],
    ["na retirada", { customer_data: { shipping_option_id: "store-pickup" } }],
    ["sem forma de pagamento gravada", { payment_method: null }],
    ["criado exatamente no início da regra", { created_at: INICIO_DA_REGRA_DE_CONTA_ISO }],
  ] as Array<[string, Record<string, unknown>]>
) {
  Deno.test(`aceite da conta: ${nome} -> lê o prazo de 7 dias, e não o de 3`, () => {
    const html = htmlDoAceite({ ...DE_CONTA, ...pedido });
    assertStringIncludes(html, FRASE_DA_CONTA);
    assertEquals(html.includes(FRASE_DO_ACEITE), false);
  });
}

for (
  const [nome, pedido, extra] of [
    [
      "criado 1 ms antes do início da regra",
      { created_at: new Date(Date.parse(INICIO_DA_REGRA_DE_CONTA_ISO) - 1).toISOString() },
      {},
    ],
    ["sem a data de criação (não dá para saber)", { created_at: undefined }, {}],
    ["com cobrança vinculada", { gateway_payment_id: "cobranca-ficticia" }, {}],
    ["a loja já aceitou", { status: "processing" }, {}],
    ["a loja já marcou o pagamento", { payment_status: "recebido_na_entrega" }, {}],
    ["pagamento online", { payment_method: "online" }, {}],
    ["aguardando pagamento", {}, { aguardandoPagamento: true }],
    ["compra no balcão", {}, { canal: "presencial" }],
  ] as Array<[string, Record<string, unknown>, { canal?: string; aguardandoPagamento?: boolean }]>
) {
  Deno.test(`aceite da conta: não aparece quando ${nome}`, () => {
    assertEquals(htmlDoAceite({ ...DE_CONTA, ...pedido }, extra).includes("aceitar o pedido"), false);
  });
}

Deno.test("aceite: sem saber se é visitante (user_id ausente) não promete cancelamento", () => {
  const html = htmlDoPedido({
    pedido: { id: UUID_PEDIDO, status: "pending", payment_method: "cash", payment_status: null },
    itens: [],
    endereco: "",
    nomeDaLoja: "Loja Teste",
    aguardandoPagamento: false,
  });
  assertEquals(html.includes("aceitar o pedido"), false);
});

for (
  const [nome, pedido, extra] of [
    ["a loja já aceitou (status confirmado)", { status: "confirmed" }, {}],
    ["a loja já marcou o pagamento", { payment_status: "recebido_na_entrega" }, {}],
    ["pagamento online já pago", { payment_method: "online", payment_status: "pago" }, {}],
    ["pagamento online, ainda sem estado de pagamento gravado (vence em 30 min, não em 3 dias)", { payment_method: "online" }, {}],
    ["Pix aguardando pagamento", { payment_method: "online", payment_status: "aguardando" }, { aguardandoPagamento: true }],
    ["o chamador marca 'aguardando pagamento' (mesmo sem método online)", {}, { aguardandoPagamento: true }],
    ["compra no balcão", {}, { canal: "presencial" }],
  ] as Array<[string, Record<string, unknown>, { canal?: string; aguardandoPagamento?: boolean }]>
) {
  Deno.test(`aceite: não aparece quando ${nome}`, () => {
    assertEquals(htmlDoAceite(pedido, extra).includes("aceitar o pedido"), false);
  });
}

Deno.test("aceite: o e-mail que sai de verdade (leitura do pedido pelo banco) leva a frase para a visitante", async () => {
  const chamadasEnvio: Array<{ para: string; assunto: string; html: string }> = [];
  const supabase = clienteFalso({
    pedido: {
      id: UUID_PEDIDO,
      user_id: null,
      status: "pending",
      customer_data: { email: "cliente@exemplo.com" },
      subtotal: 100,
      total: 100,
      payment_method: "cash",
      payment_status: null,
    },
    itens: [{ product_name: "Blusa", quantity: 1, price: 100 }],
    storeConfig: { store_name: "Loja Teste" },
    reservou: true,
  });
  const desfecho = await enviarComprovantePedido({
    supabase: supabase as never,
    orderId: UUID_PEDIDO,
    deps: {
      resolverRemetente: async () => REMETENTE_DE_TESTE,
      enviarEmail: async (args) => {
        chamadasEnvio.push(args);
      },
    },
  });
  assertEquals(desfecho, { ok: true });
  assertStringIncludes(chamadasEnvio[0].html, FRASE_DO_ACEITE);
});

// --- Lista de colunas lida do pedido: o contrato com o banco -----------------
//
// Caça de mutação de 02/12/2026: tirar `payment_status` ou `user_id` do `select`
// de `enviarComprovantePedido` NÃO derrubava nenhum teste, porque o banco falso
// devolvia a linha inteira. Estes testes usam o banco FIEL na projeção
// (`projetarPedido`): só chega ao código o que o `select` pediu.

const PEDIDO_ONLINE_PAGO = {
  id: UUID_PEDIDO,
  user_id: null,
  status: "pending",
  customer_data: { email: "cliente@exemplo.com" },
  subtotal: 100,
  total: 100,
  payment_method: "online",
  metodo_online: "pix",
  payment_status: "pago",
};

async function enviarComBancoFiel(
  pedido: Record<string, unknown>,
  extra: Partial<Parameters<typeof clienteFalso>[0]> = {},
) {
  const colunasDoPedido: string[] = [];
  const chamadasEnvio: Array<{ para: string; assunto: string; html: string }> = [];
  const supabase = clienteFalso({
    pedido,
    itens: [{ product_name: "Blusa", quantity: 1, price: 100 }],
    storeConfig: { store_name: "Loja Teste" },
    reservou: true,
    projetarPedido: true,
    colunasDoPedido,
    ...extra,
  });
  const desfecho = await enviarComprovantePedido({
    supabase: supabase as never,
    orderId: UUID_PEDIDO,
    deps: {
      resolverRemetente: async () => REMETENTE_DE_TESTE,
      enviarEmail: async (args) => {
        chamadasEnvio.push(args);
      },
    },
  });
  return { desfecho, chamadasEnvio, colunasDoPedido };
}

Deno.test("colunas do pedido: o select pede `payment_status` e `user_id` (a decisão do envio e o aviso de aceite dependem delas)", async () => {
  const { colunasDoPedido } = await enviarComBancoFiel(PEDIDO_ONLINE_PAGO);
  const primeira = colunasDoPedido[0].split(",").map((coluna) => coluna.trim());
  assertEquals(primeira.includes("payment_status"), true);
  assertEquals(primeira.includes("user_id"), true);
});

Deno.test("pedido online PAGO lido com a projeção do banco -> o comprovante sai (sem `payment_status` na lista, todo Pix pago ficaria 'não confirmado')", async () => {
  const { desfecho, chamadasEnvio } = await enviarComBancoFiel(PEDIDO_ONLINE_PAGO);
  assertEquals(desfecho, { ok: true });
  assertEquals(chamadasEnvio.length, 1);
});

Deno.test("CONTROLE do banco fiel: pedido online AINDA aguardando, lido pela mesma projeção -> pagamento_nao_confirmado e nada é enviado", async () => {
  const { desfecho, chamadasEnvio } = await enviarComBancoFiel({
    ...PEDIDO_ONLINE_PAGO,
    payment_status: "aguardando",
  });
  assertEquals(desfecho, { ok: false, motivo: "pagamento_nao_confirmado" });
  assertEquals(chamadasEnvio.length, 0);
});

Deno.test("o banco fiel de fato esconde o que o select não pediu (prova de que a projeção do teste não é decorativa)", async () => {
  const supabase = clienteFalso({
    pedido: PEDIDO_ONLINE_PAGO,
    projetarPedido: true,
  });
  const { data } = await supabase.from("marketplace_orders")
    .select("id, user_id")
    .eq("id", UUID_PEDIDO)
    .maybeSingle();
  assertEquals(data, { id: UUID_PEDIDO, user_id: null });
});

Deno.test("aceite: visitante, lida pela projeção do banco -> o e-mail leva a frase (sem `user_id` na lista ela sumiria de todas)", async () => {
  const { desfecho, chamadasEnvio } = await enviarComBancoFiel({
    id: UUID_PEDIDO,
    user_id: null,
    status: "pending",
    customer_data: { email: "cliente@exemplo.com" },
    subtotal: 100,
    total: 100,
    payment_method: "cash",
    payment_status: null,
  });
  assertEquals(desfecho, { ok: true });
  assertStringIncludes(chamadasEnvio[0].html, FRASE_DO_ACEITE);
});

Deno.test("conta: pedido de quem tem conta e sem e-mail no pedido -> a busca do e-mail da conta roda (sem `user_id` na lista ela nunca rodaria) e o e-mail leva o prazo de 7 dias", async () => {
  const idsConsultados: string[] = [];
  const { desfecho, chamadasEnvio } = await enviarComBancoFiel(
    {
      id: UUID_PEDIDO,
      user_id: "conta-1",
      status: "pending",
      customer_data: {},
      subtotal: 100,
      total: 100,
      payment_method: "cash",
      payment_status: null,
      gateway_payment_id: null,
      created_at: "2026-12-15T13:00:00+00:00",
    },
    {
      getUserById: async (id: string) => {
        idsConsultados.push(id);
        return { data: { user: { email: "da-conta@exemplo.com" } }, error: null };
      },
    },
  );
  assertEquals(desfecho, { ok: true });
  assertEquals(idsConsultados, ["conta-1"]);
  assertEquals(chamadasEnvio[0].para, "da-conta@exemplo.com");
  assertStringIncludes(chamadasEnvio[0].html, FRASE_DA_CONTA);
});

Deno.test("aceite da conta: cobrança vinculada lida pela projeção do banco -> o e-mail NÃO promete cancelamento", async () => {
  const { desfecho, chamadasEnvio } = await enviarComBancoFiel({
    id: UUID_PEDIDO,
    status: "pending",
    customer_data: { email: "cliente@exemplo.com" },
    subtotal: 100,
    total: 100,
    payment_method: "cash",
    payment_status: null,
    ...DE_CONTA,
    gateway_payment_id: "cobranca-ficticia",
  });
  assertEquals(desfecho, { ok: true });
  assertEquals(chamadasEnvio[0].html.includes("aceitar o pedido"), false);
});
