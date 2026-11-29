/**
 * Auditoria defensiva (LOTE-708, 29/11/2026): o `send-otp-email` só conferia
 * se os três campos tinham VALOR e repassava e-mail, WhatsApp e fragmento à
 * RPC `generate_order_otp_v2` sem checar tipo nem tamanho. Um `\u0000` fazia o
 * Postgres falhar e a função respondia 502 "envio_falhou" — a resposta de
 * "a loja falhou", para um corpo que é erro de quem chamou.
 *
 * Agora os três têm de ser TEXTO, sem caractere de controle e dentro do teto
 * (e-mail ≤ 254, o máximo do formato; WhatsApp ≤ 32; fragmento ≤ 36, o UUID
 * inteiro — a RPC casa o FIM do id, então nada maior que ele casa um pedido).
 * Fora disso: o mesmo `pedido_invalido` (400) do campo faltando, ANTES de
 * resolver remetente, chamar a RPC ou mandar e-mail. A regra é de FORMATO e é
 * pública: a recusa sai antes de qualquer leitura e não diz nada sobre a
 * existência do pedido. Dublês locais; dados inventados.
 */
import { assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { handler } from "./index.ts";

const COMPLETO = { email: "cliente@example.com", whatsapp: "11900000000", orderFragment: "ABC123" };

function cenario() {
  const chamadas = { remetentes: 0, rpcs: 0, consultas: 0, enviados: 0 };
  const supabase = {
    rpc: () => {
      chamadas.rpcs++;
      return Promise.resolve({ data: null, error: { message: "invalid byte sequence for encoding \"UTF8\": 0x00" } });
    },
    from() {
      chamadas.consultas++;
      throw new Error("não deve consultar nada com o corpo malformado");
    },
  };
  return {
    chamadas,
    deps: {
      supabase,
      // Remetente configurado: sem a validação nova, o corpo malformado
      // CHEGARIA à RPC (e voltaria 502), não pararia no "sem_remetente".
      resolverRemetente: () => {
        chamadas.remetentes++;
        return Promise.resolve({ origem: "ambiente" as const, usuario: "loja@example.com", senha: "x" });
      },
      enviarEmail: () => {
        chamadas.enviados++;
        return Promise.resolve();
      },
    } as never,
  };
}

function pedir(corpo: Record<string, unknown>) {
  return new Request("http://local/send-otp-email", { method: "POST", body: JSON.stringify(corpo) });
}

const LONGO = (n: number) => "a".repeat(n);

const MALFORMADOS: Array<[string, Record<string, unknown>]> = [
  // Tipo: só texto vale.
  ["e-mail objeto", { email: { toString: "x" } }],
  ["e-mail lista", { email: ["cliente@example.com"] }],
  ["e-mail número", { email: 123 }],
  ["e-mail booleano", { email: true }],
  ["WhatsApp número", { whatsapp: 11900000000 }],
  ["WhatsApp objeto", { whatsapp: { ddd: "11" } }],
  ["fragmento número", { orderFragment: 123456 }],
  ["fragmento lista", { orderFragment: ["ABC123"] }],
  // Caractere de controle: o `\u0000` derrubava a RPC (502).
  ["e-mail com \\u0000", { email: "cliente@example.com\u0000" }],
  ["WhatsApp com \\u0000", { whatsapp: "1190000\u00000000" }],
  ["fragmento com \\u0000", { orderFragment: "ABC\u0000123" }],
  ["e-mail com quebra de linha", { email: "cliente@example.com\r\nBcc: outro@example.com" }],
  ["fragmento com tab", { orderFragment: "ABC123\t" }],
  ["WhatsApp com DEL", { whatsapp: "11900000000\u007f" }],
  // Tamanho: um acima do teto.
  ["e-mail com 255", { email: `${LONGO(243)}@example.com` }],
  ["WhatsApp com 33", { whatsapp: "1".repeat(33) }],
  ["fragmento com 37", { orderFragment: "a".repeat(37) }],
];

for (const [rotulo, troca] of MALFORMADOS) {
  Deno.test(`${rotulo}: 400 pedido_invalido e NADA acontece (sem remetente, sem RPC, sem e-mail)`, async () => {
    const c = cenario();
    const r = await handler(pedir({ ...COMPLETO, ...troca }), c.deps);
    assertEquals(r.status, 400);
    assertEquals(await r.json(), { ok: false, motivo: "pedido_invalido" });
    assertEquals(c.chamadas, { remetentes: 0, rpcs: 0, consultas: 0, enviados: 0 });
  });
}

Deno.test("CONTROLE: no teto exato (e-mail 254, WhatsApp 32, fragmento 36) o fluxo SEGUE até a RPC", async () => {
  const c = cenario();
  const corpo = {
    email: `${LONGO(242)}@example.com`,
    whatsapp: "1".repeat(32),
    orderFragment: "3f2b9c1e-0000-4000-8000-00000000abcd",
  };
  assertEquals(corpo.email.length, 254);
  assertEquals(corpo.orderFragment.length, 36);
  await handler(pedir(corpo), c.deps);
  assertEquals(c.chamadas.remetentes, 1);
  assertEquals(c.chamadas.rpcs, 1);
});

Deno.test("CONTROLE: espaço e máscara comuns (não são controle) seguem até a RPC, que decide", async () => {
  const c = cenario();
  await handler(pedir({ email: " cliente@example.com ", whatsapp: "(11) 90000-0000", orderFragment: "abc123" }), c.deps);
  assertEquals(c.chamadas.rpcs, 1);
});
