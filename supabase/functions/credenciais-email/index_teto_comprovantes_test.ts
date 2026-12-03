// @ts-nocheck
/**
 * credenciais-email — teto diário de comprovantes da loja (03/12/2026).
 *
 * A edge expõe `teto_comprovantes_atingido` dentro de `montarStatus()`
 * (usada por `status`, `salvar` e `remover`), consultando a RPC
 * `o_teto_do_comprovante_da_loja_foi_atingido`.
 *
 * Fail-open obrigatório: se o banco ainda não tem a RPC (PGRST202), se a
 * consulta falhar, lançar, pendurar (> 3 s) ou devolver algo que não é `true`
 * estrito, a resposta continua 200 com `teto_comprovantes_atingido: false`.
 */
import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { FakeTime } from "https://deno.land/std@0.177.0/testing/time.ts";
import {
  bancoFalso,
  CHAVE_CIFRA_TESTE,
  env,
  registroCifrado,
} from "../_shared/email-da-loja_fixtures.ts";
import { handler } from "./index.ts";

const COFRE = { MP_CHAVES_ENCRYPTION_KEY: CHAVE_CIFRA_TESTE };
const T0 = Date.parse("2026-12-03T12:00:00.000Z");

function requisicao(corpo: unknown) {
  return new Request("http://local/credenciais-email", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer jwt-de-teste",
    },
    body: JSON.stringify(corpo),
  });
}

function montar(opcoes: { banco?: Parameters<typeof bancoFalso>[0] } = {}) {
  const banco = bancoFalso(opcoes.banco);
  const deps = {
    supabase: banco,
    adminAtual: () => Promise.resolve("uid-admin"),
    donoAtual: () => Promise.resolve(null),
    env: env(COFRE),
    agora: () => T0,
    enviarEmail: () => Promise.resolve({ origem: "painel" }),
    verificarRemetente: () => Promise.resolve(),
  };
  return { banco, deps };
}

async function chamar(c: ReturnType<typeof montar>, corpo: unknown) {
  const resposta = await handler(requisicao(corpo), c.deps);
  const texto = await resposta.text();
  return { status: resposta.status, texto, json: JSON.parse(texto) };
}

Deno.test("teto de comprovantes: RPC retorna true -> status, salvar e remover devolvem teto_comprovantes_atingido=true", async () => {
  const chamadas: string[] = [];
  const rpc = (fn: string) => {
    chamadas.push(fn);
    return Promise.resolve({ data: true, error: null });
  };

  const cStatus = montar({ banco: { registro: await registroCifrado(), rpc } });
  const rStatus = await chamar(cStatus, { acao: "status" });
  assertEquals(rStatus.status, 200);
  assertEquals(rStatus.json.teto_comprovantes_atingido, true);

  const cSalvar = montar({ banco: { rpc } });
  const rSalvar = await chamar(cSalvar, {
    acao: "salvar",
    usuario: "nova.loja@gmail.com",
    senha: "abcdefghijklmnop",
  });
  assertEquals(rSalvar.status, 200);
  assertEquals(rSalvar.json.teto_comprovantes_atingido, true);

  const cRemover = montar({
    banco: { registro: await registroCifrado(), rpc },
  });
  const rRemover = await chamar(cRemover, { acao: "remover" });
  assertEquals(rRemover.status, 200);
  assertEquals(rRemover.json.teto_comprovantes_atingido, true);

  assertEquals(chamadas, [
    "o_teto_do_comprovante_da_loja_foi_atingido",
    "o_teto_do_comprovante_da_loja_foi_atingido",
    "o_teto_do_comprovante_da_loja_foi_atingido",
  ]);
});

Deno.test("teto de comprovantes: RPC retorna false -> teto_comprovantes_atingido=false", async () => {
  const c = montar({
    banco: {
      rpc: () => Promise.resolve({ data: false, error: null }),
    },
  });
  const r = await chamar(c, { acao: "status" });
  assertEquals(r.status, 200);
  assertEquals(r.json.teto_comprovantes_atingido, false);
});

Deno.test("teto de comprovantes fail-open: PGRST202, erro, exceção síncrona/assíncrona, resposta não-booleana e rpc ausente -> 200 com false", async () => {
  const casos: Array<[string, Parameters<typeof bancoFalso>[0]["rpc"]]> = [
    [
      "PGRST202",
      () =>
        Promise.resolve({
          data: null,
          error: {
            code: "PGRST202",
            message:
              "Could not find the function public.o_teto_do_comprovante_da_loja_foi_atingido",
          },
        }),
    ],
    [
      "erro qualquer do banco",
      () =>
        Promise.resolve({
          data: true,
          error: { message: "SEGREDO_BANCO_NAO_VAZA" },
        }),
    ],
    [
      "rejeição assíncrona",
      () => Promise.reject(new Error("SEGREDO_REDE_NAO_VAZA")),
    ],
    [
      "exceção síncrona",
      () => {
        throw new Error("SEGREDO_SYNC_NAO_VAZA");
      },
    ],
    ["string 'sim'", () => Promise.resolve({ data: "sim", error: null })],
    ["número 1", () => Promise.resolve({ data: 1, error: null })],
    ["null", () => Promise.resolve({ data: null, error: null })],
    [
      "objeto",
      () => Promise.resolve({ data: { atingido: true }, error: null }),
    ],
    ["rpc ausente", undefined],
  ];

  for (const [nome, rpc] of casos) {
    const c = montar({ banco: { rpc } });
    const r = await chamar(c, { acao: "status" });
    assertEquals(r.status, 200, nome);
    assertEquals(r.json.teto_comprovantes_atingido, false, nome);
    assertEquals(r.texto.includes("SEGREDO_"), false, nome);
    assertEquals(r.texto.includes("PGRST202"), false, nome);
  }
});

Deno.test("teto de comprovantes fail-open: RPC que pendura é cortada aos 3000 ms (relógio falso) e devolve 200 com false", async () => {
  const tempo = new FakeTime();
  try {
    const c = montar({
      banco: {
        rpc: () => new Promise(() => {}),
      },
    });
    let resposta: Awaited<ReturnType<typeof chamar>> | null = null;
    chamar(c, { acao: "status" }).then((r) => {
      resposta = r;
    });
    await tempo.tickAsync(2_999);
    for (let i = 0; i < 30; i++) await Promise.resolve();
    assertEquals(resposta, null, "aos 2.999 ms ainda aguarda a RPC");
    await tempo.tickAsync(1);
    for (let i = 0; i < 30; i++) await Promise.resolve();
    assert(resposta !== null, "aos 3.000 ms corta e responde");
    assertEquals(resposta.status, 200);
    assertEquals(resposta.json.teto_comprovantes_atingido, false);
  } finally {
    tempo.restore();
  }
});
