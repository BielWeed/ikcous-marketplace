import {
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { codigoSeguroDoErro, identificadorSeguroDeLog } from "./erro-seguro.ts";

const TOKEN_FICTICIO = "APP_USR-999988887777-120300-abcdef1234567890abcdef1234567890-987654321";

Deno.test("codigoSeguroDoErro: devolve códigos fechados e NUNCA vaza message, details ou token", () => {
  assertEquals(codigoSeguroDoErro(new Error("tempo_esgotado")), "tempo_esgotado");
  assertEquals(codigoSeguroDoErro(new DOMException("aborted", "AbortError")), "tempo_esgotado");
  assertEquals(
    codigoSeguroDoErro({ code: "23505", message: `violação com ${TOKEN_FICTICIO}`, details: "cliente@exemplo.com" }),
    "23505",
  );
  assertEquals(
    codigoSeguroDoErro({ code: "PGRST116", message: "detalhe bruto" }),
    "PGRST116",
  );
  assertEquals(
    codigoSeguroDoErro({ status: 503, message: `falha ${TOKEN_FICTICIO}` }),
    "HTTP 503",
  );
  assertEquals(
    codigoSeguroDoErro(new TypeError(`Bearer ${TOKEN_FICTICIO} cliente@exemplo.com`)),
    "TypeError",
  );
  // Mesmo se alguém contaminar code ou Error.name com um segredo/token, lista branca fecha!
  assertEquals(codigoSeguroDoErro({ code: TOKEN_FICTICIO, message: TOKEN_FICTICIO }), "erro_inesperado");
  const erroComNomeSujeira = new Error("segredo");
  erroComNomeSujeira.name = TOKEN_FICTICIO;
  assertEquals(codigoSeguroDoErro(erroComNomeSujeira), "Error");
  assertEquals(codigoSeguroDoErro(TOKEN_FICTICIO), "erro_inesperado");
  assertEquals(codigoSeguroDoErro(null), "erro_inesperado");
  assertEquals(codigoSeguroDoErro(undefined), "erro_inesperado");
});

Deno.test("identificadorSeguroDeLog: aceita só rótulo simples curto e rejeita token/texto livre", () => {
  assertEquals(identificadorSeguroDeLog("tipo_novo"), "tipo_novo");
  assertEquals(identificadorSeguroDeLog("estado_2"), "estado_2");
  assertEquals(identificadorSeguroDeLog(TOKEN_FICTICIO), "desconhecido");
  assertEquals(identificadorSeguroDeLog("texto com espaço"), "desconhecido");
  assertEquals(identificadorSeguroDeLog({ tipo: "x" }), "desconhecido");
  assertEquals(identificadorSeguroDeLog(null), "desconhecido");
});
