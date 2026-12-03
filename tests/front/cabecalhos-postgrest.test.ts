import { describe, expect, it } from "vitest";

import { cabecalhosPostgrest } from "@/hospedagem/cabecalhosPostgrest";
import { IdentityError } from "@/lib/storeIdentity";

function jwtDeTeste(role: string): string {
  const payload = Buffer.from(JSON.stringify({ role })).toString("base64url");
  return `eyJhbGciOiJIUzI1NiJ9.${payload}.assinatura`;
}

const CHAVE_PUBLISHABLE = "sb_publishable_teste_valido";
const CHAVE_ANON_JWT = jwtDeTeste("anon");
const CHAVE_SERVICE_ROLE = jwtDeTeste("service_role");
const CHAVE_AUTHENTICATED = jwtDeTeste("authenticated");

describe("cabecalhosPostgrest", () => {
  it("chave publishable envia apenas apikey, sem Authorization", () => {
    const cabecalhos = cabecalhosPostgrest(CHAVE_PUBLISHABLE);

    expect(cabecalhos).toEqual({ apikey: CHAVE_PUBLISHABLE });
    expect("Authorization" in cabecalhos).toBe(false);
    expect(new Headers(cabecalhos).get("authorization")).toBeNull();
  });

  it("chave publishable preserva cabecalhos extras sem adicionar Authorization", () => {
    const cabecalhos = cabecalhosPostgrest(CHAVE_PUBLISHABLE, {
      "content-type": "application/json",
      Accept: "application/json",
    });

    expect(cabecalhos).toEqual({
      apikey: CHAVE_PUBLISHABLE,
      "content-type": "application/json",
      Accept: "application/json",
    });
    expect("Authorization" in cabecalhos).toBe(false);
  });

  it("chave anon-jwt legada envia apikey e Authorization Bearer, preservando extras", () => {
    const cabecalhos = cabecalhosPostgrest(CHAVE_ANON_JWT, {
      "content-type": "application/json",
    });

    expect(cabecalhos).toEqual({
      apikey: CHAVE_ANON_JWT,
      "content-type": "application/json",
      Authorization: `Bearer ${CHAVE_ANON_JWT}`,
    });
  });

  it("chave anon-jwt sem extras envia apikey e Authorization Bearer", () => {
    const cabecalhos = cabecalhosPostgrest(CHAVE_ANON_JWT);

    expect(cabecalhos).toEqual({
      apikey: CHAVE_ANON_JWT,
      Authorization: `Bearer ${CHAVE_ANON_JWT}`,
    });
  });

  it.each([
    ["sb_secret_ (nova secreta)", "sb_secret_curta"],
    ["JWT service_role", CHAVE_SERVICE_ROLE],
    ["JWT authenticated", CHAVE_AUTHENTICATED],
    ["vazia", ""],
    ["texto qualquer", "chave-que-nao-e-publica"],
    ["espacos", "   "],
    ["publishable com espaco", " sb_publishable_teste "],
    ["publishable com CRLF", "sb_publishable_teste\r\nX-Injected: 1"],
  ])(
    "recusa chave nao-publica (%s) lancando IdentityError(IDENTITY_KEY)",
    (_rotulo, chaveInvalida) => {
      try {
        cabecalhosPostgrest(chaveInvalida);
        expect.unreachable("deveria ter lancado IdentityError");
      } catch (erro) {
        expect(erro).toBeInstanceOf(IdentityError);
        expect((erro as IdentityError).code).toBe("IDENTITY_KEY");
      }
    },
  );

  it("extras nunca sobrescrevem apikey nem injetam Authorization em chave publishable", () => {
    const cabecalhos = cabecalhosPostgrest(CHAVE_PUBLISHABLE, {
      apikey: "sb_publishable_outra",
      APIKEY: "sb_publishable_outra_2",
      Authorization: "Bearer indevido",
      authorization: "Bearer indevido_2",
      Accept: "application/json",
    });

    expect(cabecalhos).toEqual({
      apikey: CHAVE_PUBLISHABLE,
      Accept: "application/json",
    });
    expect(new Headers(cabecalhos).get("authorization")).toBeNull();
  });

  it("extras nunca sobrescrevem apikey nem Authorization em chave anon-jwt", () => {
    const cabecalhos = cabecalhosPostgrest(CHAVE_ANON_JWT, {
      apikey: "sb_publishable_outra",
      APIKEY: "sb_publishable_outra_2",
      Authorization: "Bearer indevido",
      authorization: "Bearer indevido_2",
      "content-type": "application/json",
    });

    expect(cabecalhos).toEqual({
      apikey: CHAVE_ANON_JWT,
      "content-type": "application/json",
      Authorization: `Bearer ${CHAVE_ANON_JWT}`,
    });
  });

  it("e idempotente e devolve objetos independentes a cada chamada", () => {
    const primeiro = cabecalhosPostgrest(CHAVE_PUBLISHABLE, {
      Accept: "application/json",
    });
    primeiro.Accept = "text/plain";
    const segundo = cabecalhosPostgrest(CHAVE_PUBLISHABLE, {
      Accept: "application/json",
    });

    expect(segundo).toEqual({
      apikey: CHAVE_PUBLISHABLE,
      Accept: "application/json",
    });
  });
});
