// @ts-nocheck
/**
 * Prazo absoluto do SMTP no `credenciais-email`: tanto `salvar` (via
 * `verificarRemetente`) quanto `testar` (via `enviarEmail`) precisam repassar
 * `{ prazoFinalMs }` finito alinhado a `tempoDoEnvioMs`, para que o socket TCP
 * real seja destruído no prazo em vez de continuar aberto após `comTempoLimite`.
 */
import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { CHAVE_SETTINGS_EMAIL } from "../_shared/email-da-loja.ts";
import {
  bancoFalso,
  CHAVE_CIFRA_TESTE,
  env,
  registroCifrado,
} from "../_shared/email-da-loja_fixtures.ts";
import { ErroDeEnvio } from "../_shared/smtp.ts";
import { handler } from "./index.ts";

const COFRE = { MP_CHAVES_ENCRYPTION_KEY: CHAVE_CIFRA_TESTE };
const T0 = Date.parse("2026-12-02T12:00:00.000Z");
const SALVAR_BOM = { acao: "salvar", usuario: "Nova.Loja@Gmail.com", senha: "abcdefghijklmnop" };

function req(corpo: unknown) {
  return new Request("http://local/credenciais-email", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer jwt-de-teste" },
    body: JSON.stringify(corpo),
  });
}

function bancoComUpdate(opcoes?: Parameters<typeof bancoFalso>[0]) {
  const banco = bancoFalso(opcoes);
  const fromOriginal = banco.from.bind(banco);
  banco.from = (tabela: string) => ({
    ...fromOriginal(tabela),
    update: (linha: { value: string }) => {
      const filtros = new Map<string, string>();
      const consulta = {
        eq: (coluna: string, valor: string) => {
          filtros.set(coluna, valor);
          return consulta;
        },
        select: () => consulta,
        maybeSingle: async () => {
          const chave = filtros.get("key");
          const atual = banco.estado.valores.get(chave);
          if (atual === undefined || atual !== filtros.get("value")) {
            return { data: null, error: null };
          }
          banco.estado.escritas.push({ acao: "update", key: chave, value: linha.value });
          banco.estado.valores.set(chave, linha.value);
          return { data: { key: chave }, error: null };
        },
      };
      return consulta;
    },
  });
  return banco;
}

Deno.test("credenciais-email salvar: repassa prazoFinalMs finito para verificarRemetente alinhado a tempoDoEnvioMs", async () => {
  let depsRecebidas: { prazoFinalMs?: number } | undefined;
  const antes = performance.now();
  const r = await handler(req(SALVAR_BOM), {
    supabase: bancoComUpdate(),
    adminAtual: async () => "uid-admin",
    donoAtual: async () => null,
    env: env(COFRE),
    agora: () => T0,
    tempoDoEnvioMs: 4_500,
    verificarRemetente: async (_remetente: unknown, deps?: { prazoFinalMs?: number }) => {
      depsRecebidas = deps;
    },
  });
  const depois = performance.now();
  assertEquals(r.status, 200);
  assertEquals(typeof depsRecebidas?.prazoFinalMs, "number", "verificarRemetente precisa receber prazoFinalMs");
  assert(Number.isFinite(depsRecebidas!.prazoFinalMs), "prazoFinalMs precisa ser finito");
  assert(
    depsRecebidas!.prazoFinalMs! >= antes + 4_000 && depsRecebidas!.prazoFinalMs! <= depois + 4_500,
    `prazo fora do esperado (~4500 ms): ${depsRecebidas!.prazoFinalMs! - antes} ms`,
  );
});

Deno.test("credenciais-email testar: repassa prazoFinalMs finito para enviarEmail alinhado a tempoDoEnvioMs", async () => {
  let depsRecebidas: { prazoFinalMs?: number } | undefined;
  const antes = performance.now();
  const r = await handler(req({ acao: "testar" }), {
    supabase: bancoComUpdate({ registro: await registroCifrado() }),
    adminAtual: async () => "uid-admin",
    donoAtual: async () => null,
    env: env(COFRE),
    agora: () => T0,
    tempoDoEnvioMs: 3_200,
    enviarEmail: async (_m: unknown, _r: unknown, deps?: { prazoFinalMs?: number }) => {
      depsRecebidas = deps;
      return { origem: "painel" };
    },
  });
  const depois = performance.now();
  assertEquals(r.status, 200);
  assertEquals(typeof depsRecebidas?.prazoFinalMs, "number", "enviarEmail precisa receber prazoFinalMs");
  assert(Number.isFinite(depsRecebidas!.prazoFinalMs), "prazoFinalMs precisa ser finito");
  assert(
    depsRecebidas!.prazoFinalMs! >= antes + 2_700 && depsRecebidas!.prazoFinalMs! <= depois + 3_200,
    `prazo fora do esperado (~3200 ms): ${depsRecebidas!.prazoFinalMs! - antes} ms`,
  );
});

Deno.test("credenciais-email salvar e testar: timeout pelo prazoFinalMs do SMTP vira sem_conexao (422 no salvar, ok=false no testar)", async () => {
  const bancoSalvar = bancoComUpdate();
  const rSalvar = await handler(req(SALVAR_BOM), {
    supabase: bancoSalvar,
    adminAtual: async () => "uid-admin",
    donoAtual: async () => null,
    env: env(COFRE),
    agora: () => T0,
    tempoDoEnvioMs: 500,
    verificarRemetente: async (_r: unknown, deps?: { prazoFinalMs?: number }) => {
      assert(typeof deps?.prazoFinalMs === "number" && Number.isFinite(deps.prazoFinalMs));
      throw new ErroDeEnvio({ code: "ETIMEDOUT" });
    },
  });
  assertEquals(rSalvar.status, 422);
  assertEquals((await rSalvar.json()).motivo, "sem_conexao");

  const rTestar = await handler(req({ acao: "testar" }), {
    supabase: bancoComUpdate({ registro: await registroCifrado() }),
    adminAtual: async () => "uid-admin",
    donoAtual: async () => null,
    env: env(COFRE),
    agora: () => T0,
    tempoDoEnvioMs: 500,
    enviarEmail: async (_m: unknown, _r: unknown, deps?: { prazoFinalMs?: number }) => {
      assert(typeof deps?.prazoFinalMs === "number" && Number.isFinite(deps.prazoFinalMs));
      throw new ErroDeEnvio({ code: "ETIMEDOUT" });
    },
  });
  assertEquals(rTestar.status, 200);
  const corpoTestar = await rTestar.json();
  assertEquals(corpoTestar.ok, false);
  assertEquals(corpoTestar.motivo, "sem_conexao");
});

Deno.test("salvar Gmail reconecta uma vez dentro do mesmo prazo e só grava após o Google aceitar", async () => {
  const banco = bancoComUpdate();
  const prazos: number[] = [];
  const r = await handler(req(SALVAR_BOM), {
    supabase: banco,
    adminAtual: () => Promise.resolve("uid-admin"),
    donoAtual: () => Promise.resolve(null),
    env: env(COFRE),
    agora: () => T0,
    verificarRemetente: (_remetente, deps) => {
      assert(!banco.estado.valores.has(CHAVE_SETTINGS_EMAIL));
      prazos.push(deps.prazoFinalMs);
      return prazos.length === 1
        ? Promise.reject(new ErroDeEnvio({ code: "EAI_AGAIN" }))
        : Promise.resolve();
    },
  });
  assertEquals(r.status, 200);
  assertEquals(prazos.length, 2);
  assertEquals(prazos[0], prazos[1]);
  assert(banco.estado.valores.has(CHAVE_SETTINGS_EMAIL));
});

Deno.test("salvar Gmail limita a duas conexões e registra somente causas fixas", async () => {
  const banco = bancoComUpdate();
  const avisos: unknown[][] = [];
  const original = console.warn;
  let tentativas = 0;
  try {
    console.warn = (...args: unknown[]) => { avisos.push(args); };
    const r = await handler(req(SALVAR_BOM), {
      supabase: banco,
      adminAtual: () => Promise.resolve("uid-admin"),
      donoAtual: () => Promise.resolve(null),
      env: env(COFRE),
      agora: () => T0,
      verificarRemetente: () => {
        tentativas += 1;
        const erro = new ErroDeEnvio({ code: "EDNS" });
        erro.message = SALVAR_BOM.senha;
        return Promise.reject(erro);
      },
    });
    assertEquals(r.status, 422);
    assertEquals((await r.json()).motivo, "sem_conexao");
    assertEquals(tentativas, 2);
    assert(!banco.estado.valores.has(CHAVE_SETTINGS_EMAIL));
    const log = JSON.stringify(avisos);
    assert(log.includes("EDNS"));
    assert(!log.includes(SALVAR_BOM.senha));
    assert(!log.includes(SALVAR_BOM.usuario));
  } finally {
    console.warn = original;
  }
});

Deno.test("salvar Gmail mantém uma tentativa se o login pode ter chegado ao Google ou falta tempo", async () => {
  for (const { code, tempoDoEnvioMs, motivo } of [
    { code: "EAUTH", tempoDoEnvioMs: 25_000, motivo: "senha_errada" },
    { code: "ECONNRESET", tempoDoEnvioMs: 25_000, motivo: "sem_conexao" },
    { code: "ETIMEDOUT", tempoDoEnvioMs: 25_000, motivo: "sem_conexao" },
    { code: "ESOCKET", tempoDoEnvioMs: 25_000, motivo: "sem_conexao" },
    { code: "ECONNECTION", tempoDoEnvioMs: 25_000, motivo: "sem_conexao" },
    { code: "ECONNREFUSED", tempoDoEnvioMs: 500, motivo: "sem_conexao" },
  ]) {
    let tentativas = 0;
    const r = await handler(req(SALVAR_BOM), {
      supabase: bancoComUpdate(),
      adminAtual: () => Promise.resolve("uid-admin"),
      donoAtual: () => Promise.resolve(null),
      env: env(COFRE),
      agora: () => T0,
      tempoDoEnvioMs,
      verificarRemetente: () => {
        tentativas += 1;
        return Promise.reject(new ErroDeEnvio({ code }));
      },
    });
    assertEquals(r.status, 422);
    assertEquals((await r.json()).motivo, motivo);
    assertEquals(tentativas, 1);
  }
});
