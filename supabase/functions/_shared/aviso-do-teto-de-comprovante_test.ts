// @ts-nocheck
/**
 * O aviso à lojista quando o teto de comprovantes da loja é atingido (02/12/2026).
 *
 * Cada caso fecha uma borda: o motivo que NÃO é o teto da loja não avisa, banco sem a função não derruba nada, um aviso por
 * dia (inclusive na virada do dia de Brasília), falha da reserva não avisa no escuro, push que não chega a ninguém libera a
 * reserva, pergunta que pendura não segura quem chamou, e o texto nunca leva número.
 */
import { assert, assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  AVISO_DO_TETO_DE_COMPROVANTE,
  avisarSeOTetoDaLojaFoiAtingido,
  chaveDoAvisoDoTeto,
} from "./aviso-do-teto-de-comprovante.ts";

type Chamada = { fn: string; args: unknown };

/** Um banco falso que só sabe as três RPCs que o aviso usa. */
function banco(opcoes: {
  pergunta?: unknown;
  perguntaFalha?: "erro" | "lanca" | "pendura";
  reserva?: string | "erro";
}) {
  const chamadas: Chamada[] = [];
  return {
    chamadas,
    rpc: (fn: string, args?: unknown) => {
      chamadas.push({ fn, args });
      if (fn === "o_teto_do_comprovante_da_loja_foi_atingido") {
        if (opcoes.perguntaFalha === "lanca") throw new Error("rpc is not a function");
        if (opcoes.perguntaFalha === "pendura") return new Promise(() => {});
        if (opcoes.perguntaFalha === "erro") {
          return Promise.resolve({ data: null, error: { code: "PGRST202", message: "function not found" } });
        }
        return Promise.resolve({ data: opcoes.pergunta, error: null });
      }
      if (fn === "reservar_aviso_ao_lojista") {
        if (opcoes.reserva === "erro") return Promise.resolve({ data: null, error: { message: "boom" } });
        return Promise.resolve({ data: opcoes.reserva ?? "reservado", error: null });
      }
      return Promise.resolve({ data: true, error: null }); // confirmar_ / liberar_aviso_ao_lojista
    },
  };
}

const DIA_DO_TESTE = Date.parse("2026-12-02T15:00:00Z");

function pushQue(entrega: number) {
  const avisos: unknown[] = [];
  return {
    avisos,
    enviar: async ({ aviso }: { aviso: unknown }) => {
      avisos.push(aviso);
      return entrega;
    },
  };
}

function silencio<T>(fn: () => Promise<T>): Promise<T> {
  const original = console.error;
  console.error = () => {};
  return fn().finally(() => {
    console.error = original;
  });
}

Deno.test("o teto da loja foi o motivo: UM push com o texto fixo, pela reserva do dia, e a reserva é confirmada", async () => {
  const supabase = banco({ pergunta: true });
  const push = pushQue(2);
  const desfecho = await avisarSeOTetoDaLojaFoiAtingido({
    supabase,
    deps: { agora: () => DIA_DO_TESTE, enviarPushContado: push.enviar },
  });
  assertEquals(desfecho, "avisou");
  assertEquals(push.avisos, [AVISO_DO_TETO_DE_COMPROVANTE]);
  assertEquals(supabase.chamadas.map((c) => c.fn), [
    "o_teto_do_comprovante_da_loja_foi_atingido",
    "reservar_aviso_ao_lojista",
    "confirmar_aviso_ao_lojista",
  ]);
  assertEquals(supabase.chamadas[1].args, { p_chave: "comprovante-teto:2026-12-02" });
});

for (const [nome, pergunta] of [
  ["false (foi o teto de 10 da cliente, não o da loja)", false],
  ["null", null],
  ["texto 'true' (resposta torta)", "true"],
  ["1 (resposta torta)", 1],
  ["objeto", { atingido: true }],
] as Array<[string, unknown]>) {
  Deno.test(`a resposta ${nome} NÃO avisa a lojista nem gasta a reserva do dia`, async () => {
    const supabase = banco({ pergunta });
    const push = pushQue(1);
    const desfecho = await avisarSeOTetoDaLojaFoiAtingido({
      supabase,
      deps: { agora: () => DIA_DO_TESTE, enviarPushContado: push.enviar },
    });
    assertEquals(desfecho, "nao_foi_o_teto_da_loja");
    assertEquals(push.avisos.length, 0);
    assertEquals(supabase.chamadas.map((c) => c.fn), ["o_teto_do_comprovante_da_loja_foi_atingido"]);
  });
}

Deno.test("banco sem a função (edge nova antes da migration): nada é avisado, nada lança, e o log diz por quê", async () => {
  for (const perguntaFalha of ["erro", "lanca"] as const) {
    const supabase = banco({ perguntaFalha });
    const push = pushQue(1);
    const desfecho = await silencio(() =>
      avisarSeOTetoDaLojaFoiAtingido({
        supabase,
        deps: { agora: () => DIA_DO_TESTE, enviarPushContado: push.enviar },
      })
    );
    assertEquals(desfecho, "pergunta_sem_resposta", perguntaFalha);
    assertEquals(push.avisos.length, 0, perguntaFalha);
    assertEquals(supabase.chamadas.map((c) => c.fn).includes("reservar_aviso_ao_lojista"), false);
  }
});

Deno.test("o aviso do dia já saiu ('enviado') ou outra chamada está enviando ('em_envio'): não repete o push", async () => {
  for (const reserva of ["enviado", "em_envio"]) {
    const supabase = banco({ pergunta: true, reserva });
    const push = pushQue(1);
    await avisarSeOTetoDaLojaFoiAtingido({
      supabase,
      deps: { agora: () => DIA_DO_TESTE, enviarPushContado: push.enviar },
    });
    assertEquals(push.avisos.length, 0, reserva);
    assertEquals(supabase.chamadas.map((c) => c.fn), [
      "o_teto_do_comprovante_da_loja_foi_atingido",
      "reservar_aviso_ao_lojista",
    ]);
  }
});

Deno.test("a reserva falha: NÃO avisa no escuro (senão 'um por dia' viraria 'um por pedido recusado')", async () => {
  const supabase = banco({ pergunta: true, reserva: "erro" });
  const push = pushQue(1);
  await silencio(() =>
    avisarSeOTetoDaLojaFoiAtingido({
      supabase,
      deps: { agora: () => DIA_DO_TESTE, enviarPushContado: push.enviar },
    })
  );
  assertEquals(push.avisos.length, 0);
});

Deno.test("o push não chega a ninguém: a reserva é LIBERADA para a próxima recusa tentar de novo", async () => {
  const supabase = banco({ pergunta: true });
  const push = pushQue(0);
  await avisarSeOTetoDaLojaFoiAtingido({
    supabase,
    deps: { agora: () => DIA_DO_TESTE, enviarPushContado: push.enviar },
  });
  assertEquals(push.avisos.length, 1);
  assertEquals(supabase.chamadas.map((c) => c.fn), [
    "o_teto_do_comprovante_da_loja_foi_atingido",
    "reservar_aviso_ao_lojista",
    "liberar_aviso_ao_lojista",
  ]);
});

Deno.test("o push lança: nada sobe, a reserva é liberada", async () => {
  const supabase = banco({ pergunta: true });
  const desfecho = await silencio(() =>
    avisarSeOTetoDaLojaFoiAtingido({
      supabase,
      deps: {
        agora: () => DIA_DO_TESTE,
        enviarPushContado: async () => {
          throw new Error("push fora do ar");
        },
      },
    })
  );
  assertEquals(desfecho, "avisou");
  assertEquals(supabase.chamadas.at(-1).fn, "liberar_aviso_ao_lojista");
});

Deno.test("a pergunta pendura: quem chamou volta dentro do teto de tempo, sem avisar e sem lançar", async () => {
  const supabase = banco({ perguntaFalha: "pendura" });
  const push = pushQue(1);
  const inicio = performance.now();
  const desfecho = await avisarSeOTetoDaLojaFoiAtingido({
    supabase,
    deps: { agora: () => DIA_DO_TESTE, enviarPushContado: push.enviar, tetoMs: 30 },
  });
  assertEquals(desfecho, "sem_tempo");
  assertEquals(push.avisos.length, 0);
  assert(performance.now() - inicio < 1000, "voltou logo");
});

Deno.test("a chave é um aviso por DIA de Brasília: 23:59:59 e 00:00:00 de Brasília caem em dias diferentes", () => {
  assertEquals(chaveDoAvisoDoTeto(Date.parse("2026-12-02T02:59:59Z")), "comprovante-teto:2026-12-01");
  assertEquals(chaveDoAvisoDoTeto(Date.parse("2026-12-02T03:00:00Z")), "comprovante-teto:2026-12-02");
  assertEquals(chaveDoAvisoDoTeto(Date.parse("2026-12-02T23:59:59Z")), "comprovante-teto:2026-12-02");
  assertEquals(chaveDoAvisoDoTeto(Date.parse("2026-12-31T05:00:00Z")), "comprovante-teto:2026-12-31");
  assertEquals(chaveDoAvisoDoTeto(Date.parse("2027-01-01T02:00:00Z")), "comprovante-teto:2026-12-31");
});

Deno.test("o texto do aviso nunca leva número (o número é do banco, num lugar só), nem e-mail, nem pedido", () => {
  const texto = `${AVISO_DO_TETO_DE_COMPROVANTE.title} ${AVISO_DO_TETO_DE_COMPROVANTE.body}`;
  // A janela ("24 horas") é a regra do Gmail, não o teto da loja; o teto (um número do banco) nunca aparece.
  assert(!/\d/.test(texto.replace("24 horas", "")), `o texto tem número do teto: ${texto}`);
  assert(!texto.includes("@"));
  assertEquals(AVISO_DO_TETO_DE_COMPROVANTE.url, "/admin-orders");
  assert(AVISO_DO_TETO_DE_COMPROVANTE.body.length <= 260, "cabe numa notificação");
});

Deno.test("sem banco no dublê (rpc ausente): lança nada e avisa nada", async () => {
  const push = pushQue(1);
  const desfecho = await silencio(() =>
    avisarSeOTetoDaLojaFoiAtingido({
      supabase: {},
      deps: { agora: () => DIA_DO_TESTE, enviarPushContado: push.enviar },
    })
  );
  assertEquals(desfecho, "pergunta_sem_resposta");
  assertEquals(push.avisos.length, 0);
});
