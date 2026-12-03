import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  ehDestinatarioUnicoValido,
  enviarComprovantePedido,
} from "./comprovante.ts";

/**
 * PARA QUEM o comprovante vai — e de quem e' o endereco que ele mostra.
 *
 * O pedido de quem tem conta nasce SEM e-mail dentro dele: o destinatario sai de
 * `auth.admin.getUserById(pedido.user_id)`, e o endereco (quando o pedido nao
 * guarda a copia) de `user_addresses` filtrado por `pedido.address_id`. Se
 * qualquer um desses ids fosse outro (`pedido.id`, `orderId`), o resumo da compra
 * (itens, total, endereco) iria para a caixa de OUTRA pessoa.
 *
 * Os testes vizinhos (`comprovante_test.ts`) nao pegam isso: o `getUserById` de
 * la ignora o id recebido e o `.eq("id", ...)` de `user_addresses` ignora o valor,
 * entao trocar o id deixa tudo verde. Aqui os dubles HONRAM o id: cada id devolve
 * a pessoa/o endereco DELE, o id recebido e' REGISTRADO e o `para`/o endereco do
 * e-mail sao afirmados contra o dono do pedido.
 *
 * Os helpers do vizinho (`clienteFalso`) nao sao exportados; o minimo que este
 * arquivo precisa foi reescrito abaixo, sem mexer nele.
 *
 * Dados inventados: e-mails `@exemplo.com`, UUIDs fictícios.
 */

const REMETENTE_DE_TESTE = {
  origem: "ambiente" as const,
  usuario: "loja@exemplo.com",
  senha: "senha-de-teste",
  motivo: null,
  reserva: null,
};

// Tres pessoas e dois pedidos, todos com ids DIFERENTES entre si: nenhum campo
// pode ser confundido com outro por coincidencia de valor.
const PEDIDO_A = "d77c6616-c389-4caa-b5c1-9a8d7af77f72";
const PEDIDO_B = "0b1c2d3e-4f50-4a61-8b72-93a4b5c6d7e8";
const USUARIO_A = "11111111-2222-4333-8444-555555555555";
const USUARIO_B = "66666666-7777-4888-8999-aaaaaaaaaaaa";
const ENDERECO_A = "aaaaaaaa-1111-4222-8333-444444444444";
const ENDERECO_B = "bbbbbbbb-1111-4222-8333-444444444444";

const EMAIL_DO_USUARIO_A = "dona-a@exemplo.com";
const EMAIL_DO_USUARIO_B = "dono-b@exemplo.com";
// Quem estiver na tabela de contas sob o id do PEDIDO ou do ENDERECO (id errado)
// receberia o resumo de uma terceira pessoa: o duble devolve um e-mail proprio
// para esses ids, para o erro aparecer no `para` e nao como "sem e-mail".
const EMAIL_DE_ID_ERRADO = "id-errado@exemplo.com";

const ENDERECOS: Record<string, Record<string, unknown>> = {
  [ENDERECO_A]: {
    street: "Rua Fixture da Dona A",
    number: "10",
    complement: "",
    neighborhood: "Centro A",
    city: "Cidade A",
    state: "AA",
    cep: "11111111",
  },
  [ENDERECO_B]: {
    street: "Rua Fixture do Dono B",
    number: "20",
    complement: "",
    neighborhood: "Centro B",
    city: "Cidade B",
    state: "BB",
    cep: "22222222",
  },
};

// Pedido de quem tem conta: sem e-mail em `customer_data` e sem copia do endereco
// (pedido anterior a migration 20261229000000) — os dois caminhos que dependem de id.
function pedido(id: string, userId: string, addressId: string | null) {
  return {
    id,
    user_id: userId,
    address_id: addressId,
    customer_data: {},
    subtotal: 100,
    total: 100,
    payment_method: "online",
    payment_status: "pago",
  };
}

type Contas = Record<string, { email: string | null }>;

function bancoFalso(opts: {
  pedidos: Array<Record<string, unknown>>;
  contas: Contas;
}) {
  const idsDeConta: string[] = [];
  const idsDeEndereco: string[] = [];
  const idsDePedido: string[] = [];
  const reservas: string[] = [];
  const supabase = {
    rpc: async (nome: string) => {
      reservas.push(nome);
      return {
        data: nome === "reivindicar_email_de_confirmacao" ? true : null,
        error: null,
      };
    },
    from(tabela: string) {
      return {
        select(_colunas: string) {
          return {
            eq(_coluna: string, valor: unknown) {
              let resultado: { data: unknown; error: unknown };
              if (tabela === "marketplace_orders") {
                idsDePedido.push(String(valor));
                resultado = {
                  data: opts.pedidos.find((p) => p.id === valor) ?? null,
                  error: null,
                };
              } else if (tabela === "user_addresses") {
                idsDeEndereco.push(String(valor));
                resultado = { data: ENDERECOS[String(valor)] ?? null, error: null };
              } else {
                // itens do pedido e qualquer outra tabela: vazio
                resultado = { data: [], error: null };
              }
              return {
                maybeSingle: async () => resultado,
                then: (resolve: (v: unknown) => void) => resolve(resultado),
              };
            },
            in: () => Promise.resolve({ data: [], error: null }),
            limit: () => ({
              maybeSingle: async () => ({ data: { store_name: "Loja Fixture" }, error: null }),
            }),
          };
        },
      };
    },
    auth: {
      admin: {
        getUserById: async (
          id: string,
        ): Promise<{ data: { user: { email: string | null } | null }; error: { status?: number } | null }> => {
          idsDeConta.push(id);
          if (id in opts.contas) {
            // eslint-disable-next-line security/detect-object-injection -- fixture de teste: coluna/id vem do proprio teste
            return { data: { user: { email: opts.contas[id].email } }, error: null };
          }
          // id que nao e' de nenhuma conta real (ex.: id de pedido): e-mail de
          // "terceiro" — se o codigo consultar o id errado, o `para` denuncia.
          return { data: { user: { email: EMAIL_DE_ID_ERRADO } }, error: null };
        },
      },
    },
  };
  return { supabase, idsDeConta, idsDeEndereco, idsDePedido, reservas };
}

async function enviar(banco: ReturnType<typeof bancoFalso>, orderId: string) {
  const envios: Array<{ para: string; html: string }> = [];
  const avisos: string[] = [];
  const [e, w, l] = [console.error, console.warn, console.log];
  console.error = () => {};
  console.warn = (...args: unknown[]) => void avisos.push(args.map(String).join(" "));
  console.log = () => {};
  let desfecho;
  try {
    desfecho = await enviarComprovantePedido({
      supabase: banco.supabase as never,
      orderId,
      deps: {
        resolverRemetente: async () => REMETENTE_DE_TESTE,
        enviarEmail: async (args) => {
          envios.push({ para: args.para, html: args.html });
          return { origem: "ambiente" };
        },
      },
    });
  } finally {
    [console.error, console.warn, console.log] = [e, w, l];
  }
  return { desfecho, envios, avisos };
}

const CONTAS: Contas = {
  [USUARIO_A]: { email: EMAIL_DO_USUARIO_A },
  [USUARIO_B]: { email: EMAIL_DO_USUARIO_B },
};

Deno.test("destinatario: a conta consultada e' a do user_id DO PEDIDO, e o comprovante vai para o e-mail dela (nunca o de outro)", async () => {
  const banco = bancoFalso({
    pedidos: [pedido(PEDIDO_A, USUARIO_A, null), pedido(PEDIDO_B, USUARIO_B, null)],
    contas: CONTAS,
  });
  const r = await enviar(banco, PEDIDO_A);
  assertEquals(r.desfecho, { ok: true });
  assertEquals(banco.idsDeConta, [USUARIO_A], "getUserById tem de receber o user_id do pedido, e so' ele");
  assertEquals(r.envios.length, 1);
  assertEquals(r.envios[0].para, EMAIL_DO_USUARIO_A);
});

Deno.test("destinatario: dois pedidos, duas contas -> cada comprovante vai para o dono do SEU pedido", async () => {
  const banco = bancoFalso({
    pedidos: [pedido(PEDIDO_A, USUARIO_A, null), pedido(PEDIDO_B, USUARIO_B, null)],
    contas: CONTAS,
  });
  const a = await enviar(banco, PEDIDO_A);
  const b = await enviar(banco, PEDIDO_B);
  assertEquals(a.envios.map((x) => x.para), [EMAIL_DO_USUARIO_A]);
  assertEquals(b.envios.map((x) => x.para), [EMAIL_DO_USUARIO_B]);
  assertEquals(banco.idsDeConta, [USUARIO_A, USUARIO_B]);
});

Deno.test("destinatario: a conta do dono nao tem e-mail -> sem_destinatario; NAO cai no e-mail de outra conta e nao envia nada", async () => {
  const banco = bancoFalso({
    pedidos: [pedido(PEDIDO_A, USUARIO_A, null), pedido(PEDIDO_B, USUARIO_B, null)],
    contas: { ...CONTAS, [USUARIO_A]: { email: null } },
  });
  const r = await enviar(banco, PEDIDO_A);
  assertEquals(r.desfecho, { ok: false, motivo: "sem_destinatario" });
  assertEquals(r.envios.length, 0);
  assertEquals(banco.idsDeConta, [USUARIO_A]);
});

Deno.test("endereco: a linha lida de user_addresses e' a do address_id DO PEDIDO, e e' ela que aparece no e-mail", async () => {
  const banco = bancoFalso({
    pedidos: [pedido(PEDIDO_A, USUARIO_A, ENDERECO_A), pedido(PEDIDO_B, USUARIO_B, ENDERECO_B)],
    contas: CONTAS,
  });
  const r = await enviar(banco, PEDIDO_A);
  assertEquals(r.desfecho, { ok: true });
  assertEquals(banco.idsDeEndereco, [ENDERECO_A], ".eq('id', ...) de user_addresses tem de receber o address_id do pedido");
  assertEquals(r.envios.length, 1);
  assertStringIncludes(r.envios[0].html, "Rua Fixture da Dona A");
  assertEquals(r.envios[0].html.includes("Rua Fixture do Dono B"), false, "o endereco de OUTRO pedido apareceu no e-mail");
});

Deno.test("endereco: o pedido B mostra o endereco de B (a escolha segue o pedido, nao a ordem das linhas)", async () => {
  const banco = bancoFalso({
    pedidos: [pedido(PEDIDO_A, USUARIO_A, ENDERECO_A), pedido(PEDIDO_B, USUARIO_B, ENDERECO_B)],
    contas: CONTAS,
  });
  const r = await enviar(banco, PEDIDO_B);
  assertEquals(banco.idsDeEndereco, [ENDERECO_B]);
  assertStringIncludes(r.envios[0].html, "Rua Fixture do Dono B");
  assertEquals(r.envios[0].html.includes("Rua Fixture da Dona A"), false);
});

// ── Validação de destinatário único antes da reserva ─────────────────────────

const EMAILS_INVALIDOS: Array<[string, string]> = [
  ["sem arroba", "nao-e-email"],
  ["sem parte local", "@exemplo.com"],
  ["sem dominio", "cliente@"],
  ["dominio sem ponto", "cliente@localhost"],
  ["lista separada por virgula", "a@b.com, c@d.com"],
  ["formato nome com angulos", "Ana <a@b.com>"],
  ["ponto e virgula", "a@b.com;c@d.com"],
  ["aspas", "\"a\"@b.com"],
  ["barra invertida", "a\\b@c.com"],
  ["caractere nulo", "a@b.com\u0000"],
  ["CRLF injection", "a@b.com\r\nBcc: outro@exemplo.com"],
  ["LF injection", "a@b.com\nBcc: outro@exemplo.com"],
  ["DEL 0x7f", "a@b.com\u007f"],
  ["acima de 254 caracteres", `${"a".repeat(249)}@b.com`],
  ["dois pontos no dominio (sintaxe de grupo)", "a@b.com:c.com"],
  ["sintaxe de grupo RFC 5322", "grupo:vitima@exemplo.com"],
  ["comentario com parenteses", "a(x)@b.com"],
  ["domain-literal com colchetes", "a@[127.0.0.1]"],
];

for (const [rotulo, emailInvalido] of EMAILS_INVALIDOS) {
  Deno.test(`destinatario invalido (${rotulo}): sem_destinatario ANTES de reservar, sem enviar e sem vazar o valor cru no warning`, async () => {
    const banco = bancoFalso({
      pedidos: [{
        ...pedido(PEDIDO_A, "", null),
        user_id: null,
        customer_data: { email: emailInvalido },
      }],
      contas: CONTAS,
    });
    const r = await enviar(banco, PEDIDO_A);
    assertEquals(r.desfecho, { ok: false, motivo: "sem_destinatario" });
    assertEquals(banco.reservas, [], "não deve chamar RPC de reserva para destinatário inválido");
    assertEquals(r.envios.length, 0);
    assert(r.avisos.length >= 1, "deve registrar warning de sem destinatário");
    for (const aviso of r.avisos) {
      assertEquals(aviso.includes(emailInvalido), false, `warning vazou o valor cru: ${aviso}`);
    }
  });
}

Deno.test("destinatario: customer_data.email corrompido cai no e-mail valido da conta do user_id", async () => {
  for (
    const corrompido of [
      "a@b.com, c@d.com",
      "Ana <a@b.com>",
      "sem-arroba",
      "a@b.com\r\nBcc: x@y.com",
      "a@b.com:c.com",
      "grupo:vitima@exemplo.com",
      "a(x)@b.com",
      "a@[127.0.0.1]",
    ]
  ) {
    const banco = bancoFalso({
      pedidos: [{
        ...pedido(PEDIDO_A, USUARIO_A, null),
        customer_data: { email: corrompido },
      }],
      contas: CONTAS,
    });
    const r = await enviar(banco, PEDIDO_A);
    assertEquals(r.desfecho, { ok: true }, corrompido);
    assertEquals(banco.idsDeConta, [USUARIO_A], corrompido);
    assertEquals(r.envios.map((x) => x.para), [EMAIL_DO_USUARIO_A], corrompido);
  }
});

Deno.test("destinatario: customer_data.email corrompido E e-mail da conta tambem invalido -> sem_destinatario sem reservar", async () => {
  const emailContaRuim = "conta@a.com, b@c.com";
  const banco = bancoFalso({
    pedidos: [{
      ...pedido(PEDIDO_A, USUARIO_A, null),
      customer_data: { email: "Ana <invalido@exemplo.com>" },
    }],
    contas: { ...CONTAS, [USUARIO_A]: { email: emailContaRuim } },
  });
  const r = await enviar(banco, PEDIDO_A);
  assertEquals(r.desfecho, { ok: false, motivo: "sem_destinatario" });
  assertEquals(banco.idsDeConta, [USUARIO_A]);
  assertEquals(banco.reservas, []);
  assertEquals(r.envios.length, 0);
  for (const aviso of r.avisos) {
    assertEquals(aviso.includes(emailContaRuim), false);
    assertEquals(aviso.includes("invalido@exemplo.com"), false);
  }
});

Deno.test("destinatario CONTROLE positivo: +tag, subdominio, .photography e teto de 254 enviam normalmente sem consultar conta", async () => {
  const noTeto254 = `${"a".repeat(242)}@exemplo.com`;
  assertEquals(noTeto254.length, 254);
  for (
    const valido of [
      "ana+compras@exemplo.com",
      "Nome.Sobrenome+tag-1@Sub-Loja.Exemplo.COM.BR",
      "cliente@sub.loja.exemplo.com.br",
      "contato@estudio.photography",
      noTeto254,
    ]
  ) {
    const banco = bancoFalso({
      pedidos: [{
        ...pedido(PEDIDO_A, USUARIO_A, null),
        customer_data: { email: valido },
      }],
      contas: CONTAS,
    });
    const r = await enviar(banco, PEDIDO_A);
    assertEquals(r.desfecho, { ok: true }, valido);
    assertEquals(banco.idsDeConta, [], "pedido com e-mail válido não consulta a conta");
    assertEquals(banco.reservas, ["reivindicar_email_de_confirmacao"]);
    assertEquals(r.envios.map((x) => x.para), [valido]);
  }
});

Deno.test("ehDestinatarioUnicoValido: bordas diretas (vazio, 254 vs 255, pontos invalidos, controles nas pontas)", () => {
  const noTeto254 = `${"a".repeat(242)}@exemplo.com`;
  const acima255 = `${"a".repeat(249)}@b.com`;
  assertEquals(noTeto254.length, 254);
  assertEquals(acima255.length, 255);
  assertEquals(ehDestinatarioUnicoValido(noTeto254), true);
  assertEquals(ehDestinatarioUnicoValido("ana+tag@sub.loja.photography"), true);
  for (
    const invalido of [
      "",
      "   ",
      acima255,
      "a@b.com\r\n",
      "a@b.com\n",
      "a@b.com\t",
      "a@b.com\u0000",
      "a@b.com\u007f",
      "a@b.com, c@d.com",
      "Ana <a@b.com>",
      "a@.b.com",
      "a@b.",
      "a@b..com",
      "a@@b.com",
      "a@b.com:c.com",
      "grupo:vitima@exemplo.com",
      "a(x)@b.com",
      "a@[127.0.0.1]",
    ]
  ) {
    assertEquals(ehDestinatarioUnicoValido(invalido), false, JSON.stringify(invalido));
  }
});

Deno.test("destinatario: customer_data.email corrompido + falha (500) na leitura da conta -> envio_falhou sem reservar", async () => {
  const banco = bancoFalso({
    pedidos: [{
      ...pedido(PEDIDO_A, USUARIO_A, null),
      customer_data: { email: "a@b.com, c@d.com" },
    }],
    contas: CONTAS,
  });
  banco.supabase.auth.admin.getUserById = async () => ({
    data: { user: null },
    error: { status: 500 },
  });
  const r = await enviar(banco, PEDIDO_A);
  assertEquals(r.desfecho, { ok: false, motivo: "envio_falhou" });
  assertEquals(banco.reservas, []);
  assertEquals(r.envios.length, 0);
});
