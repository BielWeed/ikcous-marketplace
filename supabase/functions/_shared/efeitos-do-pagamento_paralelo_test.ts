/**
 * Execução paralela de push ao lojista + e-mail ao cliente em
 * `aplicarEfeitosDoPagamentoConfirmado` (`Promise.allSettled`).
 *
 * Prova determinística (com `FakeTime` e barreira de concorrência real):
 *   1. Push e e-mail iniciam em paralelo (reduzindo o tempo de `push + email`
 *      para `max(push, email)` tanto em `pago` quanto em `pago_apos_expirar`);
 *   2. Push travado até `tetoDoPushMs` não atrasa o início nem a entrega do
 *      e-mail, e dois tetos estourados rodam em `max(tetoPush, tetoEmail)`;
 *   3. Falha/rejeição (síncrona, assíncrona ou tardia pós-timeout) em uma perna
 *      não derruba nem impede a outra, preserva reservas atômicas
 *      (`avisos_ao_lojista` e `reivindicar_email_de_confirmacao`), evita
 *      `UnhandledPromiseRejection` e não vaza PII/segredos nos logs.
 */
import { assert, assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { FakeTime } from "jsr:@std/testing@1.0.21/time";
import { aplicarEfeitosDoPagamentoConfirmado } from "./efeitos-do-pagamento.ts";

const PEDIDO = "3f2a1b8c-4d5e-4f60-9a7b-1c2d3e4f5a6b";

function bancoComReservasAtomicas() {
  const avisos = new Map<string, { enviado: boolean }>();
  const estadoEmail = { reservado: false };
  const rpcs: Array<{ nome: string; args: Record<string, unknown> }> = [];
  return {
    avisos,
    estadoEmail,
    rpcs,
    from(_tabela: string) {
      return {
        select(_colunas: string) {
          return {
            eq: () => ({
              maybeSingle: () =>
                Promise.resolve({
                  data: { id: PEDIDO, customer_name: "Cliente Teste", total: 149.9, total_amount: null },
                  error: null,
                }),
            }),
          };
        },
      };
    },
    rpc: (nome: string, args: Record<string, unknown>) => {
      rpcs.push({ nome, args });
      if (nome === "reservar_aviso_ao_lojista") {
        const chave = String(args.p_chave);
        const linha = avisos.get(chave);
        if (linha) return Promise.resolve({ data: linha.enviado ? "enviado" : "em_envio", error: null });
        avisos.set(chave, { enviado: false });
        return Promise.resolve({ data: "reservado", error: null });
      }
      if (nome === "confirmar_aviso_ao_lojista") {
        const chave = String(args.p_chave);
        const linha = avisos.get(chave);
        if (linha) linha.enviado = true;
        return Promise.resolve({ data: Boolean(linha), error: null });
      }
      if (nome === "liberar_aviso_ao_lojista") {
        const chave = String(args.p_chave);
        const linha = avisos.get(chave);
        const apaga = Boolean(linha && !linha.enviado);
        if (apaga) avisos.delete(chave);
        return Promise.resolve({ data: apaga, error: null });
      }
      if (nome === "reivindicar_email_de_confirmacao") {
        if (estadoEmail.reservado) return Promise.resolve({ data: false, error: null });
        estadoEmail.reservado = true;
        return Promise.resolve({ data: true, error: null });
      }
      if (nome === "liberar_email_de_confirmacao") {
        estadoEmail.reservado = false;
        return Promise.resolve({ data: null, error: null });
      }
      return Promise.reject(new Error(`RPC inesperada: ${nome}`));
    },
  };
}

function capturarLogs() {
  const erros: string[] = [];
  const avisos: string[] = [];
  const origError = console.error;
  const origWarn = console.warn;
  const origLog = console.log;
  console.error = (...args: unknown[]) => {
    erros.push(args.map((x) => (typeof x === "object" && x !== null ? JSON.stringify(x) : String(x))).join(" "));
  };
  console.warn = (...args: unknown[]) => {
    avisos.push(args.map((x) => (typeof x === "object" && x !== null ? JSON.stringify(x) : String(x))).join(" "));
  };
  console.log = () => {};
  return {
    erros,
    avisos,
    restaurar() {
      console.error = origError;
      console.warn = origWarn;
      console.log = origLog;
    },
  };
}

async function drenarFakeTime(relogio: FakeTime, andamento: Promise<unknown>) {
  for (let i = 0; i < 5; i++) {
    await relogio.tickAsync(500);
    await relogio.runMicrotasks();
  }
  await andamento;
}

for (const resultado of ["pago", "pago_apos_expirar"] as const) {
  Deno.test(`paralelo '${resultado}': push 40 ms e e-mail 40 ms iniciam juntos e terminam em max(40, 40) = 40 ms`, async () => {
    using relogio = new FakeTime();
    const logs = capturarLogs();
    const banco = bancoComReservasAtomicas();
    const eventos: string[] = [];
    let pushIniciou = false;
    let emailIniciou = false;
    let terminou = false;

    const enviarEmailComReserva = async (a: { supabase: typeof banco; orderId: string }) => {
      emailIniciou = true;
      eventos.push("email:inicio");
      await a.supabase.rpc("reivindicar_email_de_confirmacao", { p_order_id: a.orderId });
      await new Promise((r) => setTimeout(r, 40));
      eventos.push("email:fim");
    };

    const andamento = aplicarEfeitosDoPagamentoConfirmado({
      supabase: banco as never,
      orderId: PEDIDO,
      resultado,
      enviarPushContado: async () => {
        pushIniciou = true;
        eventos.push("push:inicio");
        await new Promise((r) => setTimeout(r, 40));
        eventos.push("push:fim");
        return 1;
      },
      ...(resultado === "pago"
        ? { enviarComprovante: enviarEmailComReserva as never }
        : { enviarAvisoAtrasado: enviarEmailComReserva as never }),
    }).then(() => {
      terminou = true;
    });

    try {
      await relogio.runMicrotasks();
      assertEquals(pushIniciou, true, "push deve iniciar imediatamente");
      assertEquals(emailIniciou, true, "e-mail deve iniciar em paralelo sem esperar o push terminar");
      assertEquals(terminou, false);

      await relogio.tickAsync(39);
      assertEquals(terminou, false, "antes de 40 ms ainda não deve terminar");

      await relogio.tickAsync(1);
      await relogio.runMicrotasks();
      assertEquals(terminou, true, "deve terminar em 40 ms (max), não em 80 ms (soma)");

      const idxEmailInicio = eventos.indexOf("email:inicio");
      const idxPushFim = eventos.indexOf("push:fim");
      assert(idxEmailInicio >= 0 && idxPushFim >= 0 && idxEmailInicio < idxPushFim, eventos.join(" -> "));

      const chaveEsperada = resultado === "pago" ? `pedido_pago:${PEDIDO}` : `pago_fora_do_fluxo:${PEDIDO}`;
      assertEquals(banco.avisos.get(chaveEsperada), { enviado: true });
      assertEquals(banco.estadoEmail.reservado, true);
      assertEquals(logs.erros, []);
    } finally {
      await drenarFakeTime(relogio, andamento);
      logs.restaurar();
    }
  });
}

Deno.test("barreira real (sem FakeTime): push aguarda início paralelo do e-mail sem estourar timer de guarda", async () => {
  const logs = capturarLogs();
  const banco = bancoComReservasAtomicas();
  const emailJaIniciou = Promise.withResolvers<void>();
  let pushDesistiuPorTimeout = false;
  let emailIniciou = false;

  try {
    await aplicarEfeitosDoPagamentoConfirmado({
      supabase: banco as never,
      orderId: PEDIDO,
      resultado: "pago",
      enviarPushContado: async () => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const vencedor = await Promise.race([
          emailJaIniciou.promise.then(() => "paralelo"),
          new Promise<string>((resolve) => {
            timer = setTimeout(() => resolve("timeout"), 120);
          }),
        ]);
        clearTimeout(timer);
        pushDesistiuPorTimeout = vencedor === "timeout";
        return 1;
      },
      enviarComprovante: () => {
        emailIniciou = true;
        emailJaIniciou.resolve();
        return Promise.resolve();
      },
    });
    assertEquals(emailIniciou, true);
    assertEquals(
      pushDesistiuPorTimeout,
      false,
      "em paralelo o e-mail inicia imediatamente e destrava o push sem atingir o timer de 120 ms",
    );
  } finally {
    emailJaIniciou.resolve();
    logs.restaurar();
  }
});

Deno.test("push travado no teto `tetoDoPushMs` (100 ms): e-mail rápido (10 ms) inicia e conclui aos 10 ms sem esperar o teto do push", async () => {
  using relogio = new FakeTime();
  const logs = capturarLogs();
  const banco = bancoComReservasAtomicas();
  const pushPendurado = Promise.withResolvers<number>();
  let emailTerminou = false;
  let tudoTerminou = false;

  const andamento = aplicarEfeitosDoPagamentoConfirmado({
    supabase: banco as never,
    orderId: PEDIDO,
    resultado: "pago",
    tetoDoPushMs: 100,
    tetoDoEmailMs: 100,
    enviarPushContado: () => pushPendurado.promise,
    enviarComprovante: async () => {
      await new Promise((r) => setTimeout(r, 10));
      emailTerminou = true;
    },
  }).then(() => {
    tudoTerminou = true;
  });

  try {
    await relogio.tickAsync(10);
    await relogio.runMicrotasks();
    assertEquals(emailTerminou, true, "e-mail precisa concluir aos 10 ms mesmo com o push pendurado até 100 ms");
    assertEquals(tudoTerminou, false, "ainda deve aguardar o teto do push até 100 ms");

    await relogio.tickAsync(90);
    await relogio.runMicrotasks();
    assertEquals(tudoTerminou, true, "deve encerrar exatamente ao atingir tetoDoPushMs (100 ms)");
  } finally {
    pushPendurado.resolve(1);
    await drenarFakeTime(relogio, andamento);
    logs.restaurar();
  }
});

Deno.test("ambos travados nos tetos (`tetoDoPushMs: 50`, `tetoDoEmailMs: 60`): encerra em max(50, 60) = 60 ms, não 110 ms", async () => {
  using relogio = new FakeTime();
  const logs = capturarLogs();
  const banco = bancoComReservasAtomicas();
  const pushPendurado = Promise.withResolvers<number>();
  const emailPendurado = Promise.withResolvers<void>();
  let terminou = false;

  const andamento = aplicarEfeitosDoPagamentoConfirmado({
    supabase: banco as never,
    orderId: PEDIDO,
    resultado: "pago_apos_expirar",
    tetoDoPushMs: 50,
    tetoDoEmailMs: 60,
    enviarPushContado: () => pushPendurado.promise,
    enviarAvisoAtrasado: () => emailPendurado.promise,
  }).then(() => {
    terminou = true;
  });

  try {
    await relogio.tickAsync(59);
    await relogio.runMicrotasks();
    assertEquals(terminou, false);

    await relogio.tickAsync(1);
    await relogio.runMicrotasks();
    assertEquals(terminou, true, "deve encerrar em 60 ms (max), não em 110 ms (50 + 60)");
  } finally {
    pushPendurado.resolve(1);
    emailPendurado.resolve();
    await drenarFakeTime(relogio, andamento);
    logs.restaurar();
  }
});

Deno.test("isolamento em paralelo: push rejeita aos 10 ms -> libera reserva do push, e-mail de 30 ms conclui com reserva intacta e zero PII no log", async () => {
  using relogio = new FakeTime();
  const logs = capturarLogs();
  const banco = bancoComReservasAtomicas();
  let emailConcluiu = false;
  let terminou = false;

  const andamento = aplicarEfeitosDoPagamentoConfirmado({
    supabase: banco as never,
    orderId: PEDIDO,
    resultado: "pago",
    enviarPushContado: async () => {
      await new Promise((r) => setTimeout(r, 10));
      throw new Error("segredo-push-token-999 cliente@privado.invalid");
    },
    enviarComprovante: async (a) => {
      await (a.supabase as unknown as typeof banco).rpc("reivindicar_email_de_confirmacao", { p_order_id: a.orderId });
      await new Promise((r) => setTimeout(r, 30));
      emailConcluiu = true;
    },
  }).then(() => {
    terminou = true;
  });

  try {
    await relogio.tickAsync(10);
    await relogio.runMicrotasks();
    assertEquals(terminou, false, "falha do push aos 10 ms não pode encerrar antes do e-mail de 30 ms");

    await relogio.tickAsync(20);
    await relogio.runMicrotasks();
    assertEquals(terminou, true, "e-mail deve concluir aos 30 ms (paralelo), não aos 40 ms (sequencial)");

    assertEquals(emailConcluiu, true);
    assertEquals(banco.avisos.size, 0, "reserva do push deve ser liberada na falha");
    assertEquals(banco.estadoEmail.reservado, true, "reserva do e-mail deve permanecer confirmada");
    assert(logs.erros.some((l) => l.includes("push ao lojista falhou")), logs.erros.join("\n"));
    assertEquals(
      logs.erros.some((l) => l.includes("segredo-push-token-999") || l.includes("cliente@privado.invalid")),
      false,
      "log não pode vazar segredo nem PII",
    );
  } finally {
    await drenarFakeTime(relogio, andamento);
    logs.restaurar();
  }
});

Deno.test("isolamento em paralelo: e-mail rejeita aos 10 ms -> devolve reserva do e-mail, push de 30 ms confirma reserva e zero PII no log", async () => {
  using relogio = new FakeTime();
  const logs = capturarLogs();
  const banco = bancoComReservasAtomicas();
  let pushConcluiu = false;
  let terminou = false;

  const andamento = aplicarEfeitosDoPagamentoConfirmado({
    supabase: banco as never,
    orderId: PEDIDO,
    resultado: "pago",
    enviarPushContado: async () => {
      await new Promise((r) => setTimeout(r, 30));
      pushConcluiu = true;
      return 2;
    },
    enviarComprovante: async (a) => {
      await (a.supabase as unknown as typeof banco).rpc("reivindicar_email_de_confirmacao", { p_order_id: a.orderId });
      await new Promise((r) => setTimeout(r, 10));
      await (a.supabase as unknown as typeof banco).rpc("liberar_email_de_confirmacao", { p_order_id: a.orderId });
      throw new Error("smtp-senha-secreta-888 pagador@privado.invalid");
    },
  }).then(() => {
    terminou = true;
  });

  try {
    await relogio.tickAsync(10);
    await relogio.runMicrotasks();
    assertEquals(terminou, false, "falha do e-mail aos 10 ms não pode encerrar antes do push de 30 ms");

    await relogio.tickAsync(20);
    await relogio.runMicrotasks();
    assertEquals(terminou, true, "push deve concluir aos 30 ms (paralelo), não aos 40 ms (sequencial)");

    assertEquals(pushConcluiu, true);
    assertEquals(banco.avisos.get(`pedido_pago:${PEDIDO}`), { enviado: true }, "reserva do push deve ser confirmada");
    assertEquals(banco.estadoEmail.reservado, false, "reserva do e-mail deve ser devolvida");
    assert(logs.erros.some((l) => l.includes("aviso ao cliente falhou")), logs.erros.join("\n"));
    assertEquals(
      logs.erros.some((l) => l.includes("smtp-senha-secreta-888") || l.includes("pagador@privado.invalid")),
      false,
      "log não pode vazar segredo nem PII",
    );
  } finally {
    await drenarFakeTime(relogio, andamento);
    logs.restaurar();
  }
});

Deno.test("borda: rejeição tardia APÓS estourar tetoDoPushMs e tetoDoEmailMs não gera UnhandledPromiseRejection nem vaza segredo", async () => {
  using relogio = new FakeTime();
  const logs = capturarLogs();
  const banco = bancoComReservasAtomicas();
  const pushTardio = Promise.withResolvers<number>();
  const emailTardio = Promise.withResolvers<void>();
  let terminou = false;

  const andamento = aplicarEfeitosDoPagamentoConfirmado({
    supabase: banco as never,
    orderId: PEDIDO,
    resultado: "pago",
    tetoDoPushMs: 20,
    tetoDoEmailMs: 20,
    enviarPushContado: () => pushTardio.promise,
    enviarComprovante: () => emailTardio.promise,
  }).then(() => {
    terminou = true;
  });

  try {
    await relogio.tickAsync(20);
    await relogio.runMicrotasks();
    assertEquals(terminou, true, "ambos os tetos de 20 ms devem encerrar em 20 ms (max), não 40 ms");

    // Agora ambas rejeitam DEPOIS que comTempoLimite já retornou.
    pushTardio.reject(new Error("push-tardio-segredo-abc"));
    emailTardio.reject(new Error("email-tardio-segredo-xyz"));
    await relogio.runMicrotasks();
    await relogio.tickAsync(10);
    await relogio.runMicrotasks();

    assert(logs.erros.some((l) => l.includes("aviso ao cliente falhou")), logs.erros.join("\n"));
    assertEquals(
      logs.erros.some((l) => l.includes("push-tardio-segredo-abc") || l.includes("email-tardio-segredo-xyz")),
      false,
      "rejeição tardia não pode vazar mensagem sensível no log",
    );
  } finally {
    pushTardio.resolve(0);
    emailTardio.resolve();
    await drenarFakeTime(relogio, andamento);
    logs.restaurar();
  }
});
