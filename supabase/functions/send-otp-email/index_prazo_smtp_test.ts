// @ts-nocheck
/**
 * Prazo absoluto do SMTP no `send-otp-email`: o envio de OTP precisa levar
 * `prazoFinalMs` finito (alinhado a `ORCAMENTO_DO_ENVIO_MS` = 10 s, ou
 * `deps.orcamentoDoEnvioMs`), para que um SMTP pendurado devolva 502
 * `envio_falhou` dentro do orçamento em vez de prender a function pelos tetos
 * longos do nodemailer.
 */
import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { handler, ORCAMENTO_DO_ENVIO_MS } from "./index.ts";

const REMETENTE = {
  origem: "ambiente",
  usuario: "ambiente@exemplo.com",
  senha: "senha-do-ambiente",
  motivo: "sem_registro",
  reserva: null,
};
const CODIGO_GERADO = { ok: true, email: "cliente@exemplo.com", otp_code: "654321" };

function pedidoDeCodigo() {
  return new Request("http://local/send-otp-email", {
    method: "POST",
    body: JSON.stringify({
      email: "cliente@exemplo.com",
      whatsapp: "11999999999",
      orderFragment: "ABC123",
    }),
  });
}

function supabaseComCodigo() {
  return {
    rpc: async () => ({ data: CODIGO_GERADO, error: null }),
    from: () => ({
      select: () => ({
        limit: () => ({
          maybeSingle: async () => ({ data: { store_name: "Loja Teste" }, error: null }),
        }),
      }),
    }),
  };
}

Deno.test("send-otp-email: repassa prazoFinalMs finito (~10 s) no 3o argumento de enviarEmail", async () => {
  assertEquals(ORCAMENTO_DO_ENVIO_MS, 10_000);
  let depsRecebidas: { prazoFinalMs?: number } | undefined;
  const antes = performance.now();
  const r = await handler(pedidoDeCodigo(), {
    supabase: supabaseComCodigo(),
    resolverRemetente: async () => REMETENTE,
    enviarEmail: async (_mensagem: unknown, _remetente: unknown, deps?: { prazoFinalMs?: number }) => {
      depsRecebidas = deps;
      return { origem: "ambiente" };
    },
  });
  const depois = performance.now();
  assertEquals(r.status, 200);
  assertEquals(typeof depsRecebidas?.prazoFinalMs, "number", "enviarEmail precisa receber prazoFinalMs");
  assert(Number.isFinite(depsRecebidas!.prazoFinalMs), "prazoFinalMs precisa ser finito");
  assert(
    depsRecebidas!.prazoFinalMs! >= antes + ORCAMENTO_DO_ENVIO_MS - 500 &&
      depsRecebidas!.prazoFinalMs! <= depois + ORCAMENTO_DO_ENVIO_MS,
    `prazo fora do orçamento de ${ORCAMENTO_DO_ENVIO_MS} ms: ${depsRecebidas!.prazoFinalMs! - antes} ms`,
  );
});

Deno.test("send-otp-email: SMTP que estoura orcamentoDoEnvioMs responde 502 envio_falhou dentro do prazo", async () => {
  let semPrazo = false;
  const erroOriginal = console.error;
  console.error = () => {};
  const inicio = performance.now();
  let resposta: Response;
  try {
    resposta = await handler(pedidoDeCodigo(), {
      supabase: supabaseComCodigo(),
      resolverRemetente: async () => REMETENTE,
      orcamentoDoEnvioMs: 40,
      enviarEmail: async (_m: unknown, _r: unknown, deps?: { prazoFinalMs?: number }) => {
        if (typeof deps?.prazoFinalMs !== "number" || !Number.isFinite(deps.prazoFinalMs)) {
          semPrazo = true;
          return { origem: "ambiente" };
        }
        await new Promise((r) => setTimeout(r, Math.max(0, deps.prazoFinalMs! - performance.now())));
        throw Object.assign(new Error("SMTP: envio recusado (ETIMEDOUT)"), { code: "ETIMEDOUT" });
      },
    });
  } finally {
    console.error = erroOriginal;
  }
  const decorrido = performance.now() - inicio;
  assertEquals(semPrazo, false, "enviarEmail não recebeu prazoFinalMs finito");
  assertEquals(resposta.status, 502);
  assertEquals(await resposta.json(), { ok: false, motivo: "envio_falhou" });
  assert(decorrido < 300, `levou ${decorrido} ms (esperado ~40 ms)`);
});
