// @ts-nocheck
/**
 * send-order-confirmation — o teto diário de comprovantes (`teto_diario`) agora também avisa a LOJISTA (02/12/2026).
 *
 * A resposta à tela NÃO muda por causa do aviso: mesmo status, mesmo corpo, com o aviso funcionando, lançando ou
 * demorando. O aviso só dispara no desfecho `teto_diario`, nas DUAS portas (sessão e visitante), com o mesmo client.
 */
import { assert, assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { handler } from "./index.ts";

const ID = "3f2a1b8c-4d5e-4f60-9a7b-1c2d3e4f5a6b";

function bancoDoDono() {
  return {
    auth: { getUser: async () => ({ data: { user: { id: "dono" } }, error: null }) },
    from: () => {
      const b: any = {
        select: () => b,
        eq: () => b,
        maybeSingle: async () => ({ data: { user_id: "dono" }, error: null }),
      };
      return b;
    },
  };
}

function bancoDeVisitante() {
  return {
    from: () => {
      const b: any = {
        select: () => b,
        eq: () => b,
        maybeSingle: async () => ({
          data: { user_id: null, canal: "online", payment_method: "cash" },
          error: null,
        }),
      };
      return b;
    },
  };
}

const pedirComoDono = () =>
  new Request("http://localhost/send-order-confirmation", {
    method: "POST",
    headers: { Authorization: "Bearer sessao-de-teste", "Content-Type": "application/json" },
    body: JSON.stringify({ orderId: ID }),
  });
const pedirComoVisitante = () =>
  new Request("http://localhost/send-order-confirmation", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orderId: ID, comoVisitante: true }),
  });

const TETO = { ok: false, motivo: "teto_diario" };

for (
  const [porta, supabaseDa, pedir] of [
    ["sessão", bancoDoDono, pedirComoDono],
    ["visitante", bancoDeVisitante, pedirComoVisitante],
  ] as Array<[string, () => unknown, () => Request]>
) {
  Deno.test(`porta da ${porta}: teto_diario avisa a lojista UMA vez, com o MESMO client, e a resposta à tela é a de sempre`, async () => {
    const supabase = supabaseDa();
    const avisos: unknown[] = [];
    const r = await handler(pedir(), {
      supabase,
      adminAtual: async () => null,
      enviarComprovante: async () => TETO,
      avisarTeto: async (args: unknown) => {
        avisos.push(args);
        return "avisou";
      },
    });
    assertEquals(r.status, 200);
    assertEquals(await r.json(), TETO);
    assertEquals(avisos.length, 1);
    assert(avisos[0].supabase === supabase, "o aviso recebe o MESMO client que o handler usou");
  });

  for (
    const desfecho of [
      { ok: true },
      { ok: false, motivo: "ja_enviado" },
      { ok: false, motivo: "envio_falhou" },
      { ok: false, motivo: "sem_remetente" },
      { ok: false, motivo: "sem_destinatario" },
      { ok: false, motivo: "pagamento_nao_confirmado" },
    ]
  ) {
    Deno.test(`porta da ${porta}: o desfecho ${JSON.stringify(desfecho)} NÃO avisa a lojista`, async () => {
      let avisou = 0;
      const r = await handler(pedir(), {
        supabase: supabaseDa(),
        adminAtual: async () => null,
        enviarComprovante: async () => desfecho,
        avisarTeto: async () => {
          avisou += 1;
        },
      });
      assertEquals(await r.json(), desfecho);
      assertEquals(avisou, 0);
    });
  }

  Deno.test(`porta da ${porta}: o aviso LANÇA e a resposta à tela continua a mesma (200 teto_diario)`, async () => {
    const original = console.error;
    console.error = () => {};
    try {
      const r = await handler(pedir(), {
        supabase: supabaseDa(),
        adminAtual: async () => null,
        enviarComprovante: async () => TETO,
        avisarTeto: async () => {
          throw new Error("push fora do ar");
        },
      });
      assertEquals(r.status, 200);
      assertEquals(await r.json(), TETO);
    } finally {
      console.error = original;
    }
  });
}

Deno.test("sem o aviso injetado, o aviso REAL roda contra um banco sem a função e a resposta continua 200 teto_diario (edge nova antes da migration)", async () => {
  const original = console.error;
  console.error = () => {};
  try {
    const supabase = {
      ...bancoDoDono(),
      rpc: async () => ({ data: null, error: { code: "PGRST202", message: "function not found" } }),
    };
    const r = await handler(pedirComoDono(), {
      supabase,
      adminAtual: async () => null,
      enviarComprovante: async () => TETO,
    });
    assertEquals(r.status, 200);
    assertEquals(await r.json(), TETO);
  } finally {
    console.error = original;
  }
});
