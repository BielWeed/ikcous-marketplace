// O servidor de login (GoTrue) recusa senha com MAIS DE 72 BYTES (UTF-8) com
// um 400 `validation_failed` / "Password cannot be longer than 72 characters"
// (fonte: supabase/auth, internal/api/password.go — `len(password) >
// MaxPasswordLength`, e `len` de string em Go conta BYTES, não letras). Letra
// acentuada ocupa 2 bytes, emoji 4. A tela confere o mesmo teto ANTES de
// enviar, com a mesma régua de bytes do servidor.
import { describe, expect, it } from "vitest";

import {
  MENSAGEM_SENHA_LONGA,
  TETO_DA_SENHA_EM_BYTES,
  erroDeSenhaLongaDoServidor,
  senhaPassaDoTetoDoServidor,
} from "@/lib/teto-da-senha";

const bytes = (texto: string) => new TextEncoder().encode(texto).length;

describe("senhaPassaDoTetoDoServidor — a régua é BYTES, igual à do servidor", () => {
  it("o teto é 72", () => {
    expect(TETO_DA_SENHA_EM_BYTES).toBe(72);
  });

  it("72 bytes exatos passam (o limite é inclusivo)", () => {
    const senha = "a".repeat(72);
    expect(bytes(senha)).toBe(72);
    expect(senhaPassaDoTetoDoServidor(senha)).toBe(false);
  });

  it("73 bytes passam do teto", () => {
    const senha = "a".repeat(73);
    expect(bytes(senha)).toBe(73);
    expect(senhaPassaDoTetoDoServidor(senha)).toBe(true);
  });

  it("senha comum e senha vazia não passam do teto", () => {
    expect(senhaPassaDoTetoDoServidor("senha-ficticia-1")).toBe(false);
    expect(senhaPassaDoTetoDoServidor("")).toBe(false);
  });

  it("40 letras acentuadas são 80 bytes e passam do teto, mesmo sendo só 40 letras", () => {
    const senha = "é".repeat(40);
    expect(senha.length).toBe(40);
    expect(bytes(senha)).toBe(80);
    expect(senhaPassaDoTetoDoServidor(senha)).toBe(true);
  });

  it("36 letras acentuadas são exatamente 72 bytes e passam", () => {
    const senha = "ã".repeat(36);
    expect(bytes(senha)).toBe(72);
    expect(senhaPassaDoTetoDoServidor(senha)).toBe(false);
  });

  it("72 letras ASCII passam", () => {
    expect(senhaPassaDoTetoDoServidor("x".repeat(72))).toBe(false);
  });

  it("emoji conta os bytes reais (4 cada): 18 emojis = 72 passam, 19 = 76 não", () => {
    const dezoito = "😀".repeat(18);
    const dezenove = "😀".repeat(19);
    expect(bytes(dezoito)).toBe(72);
    expect(bytes(dezenove)).toBe(76);
    // `.length` do JavaScript (2 por emoji) enganaria nos dois sentidos.
    expect(dezenove.length).toBe(38);
    expect(senhaPassaDoTetoDoServidor(dezoito)).toBe(false);
    expect(senhaPassaDoTetoDoServidor(dezenove)).toBe(true);
  });

  it("espaços contam: a senha vai ao servidor crua, sem aparar", () => {
    expect(senhaPassaDoTetoDoServidor(`${"a".repeat(72)} `)).toBe(true);
  });
});

describe("a frase", () => {
  it("diz o limite e que acento conta em dobro", () => {
    expect(MENSAGEM_SENHA_LONGA).toBe(
      "Use uma senha de até 72 letras e números (acentos contam em dobro).",
    );
  });
});

describe("erroDeSenhaLongaDoServidor — a rede de segurança do tradutor", () => {
  it("o erro real do GoTrue (400 + validation_failed + mensagem) é reconhecido", () => {
    expect(
      erroDeSenhaLongaDoServidor({
        status: 400,
        code: "validation_failed",
        message: "Password cannot be longer than 72 characters",
      }),
    ).toBe(true);
  });

  it("a mensagem é comparada sem diferenciar maiúscula de minúscula", () => {
    expect(
      erroDeSenhaLongaDoServidor({
        status: 400,
        message: "PASSWORD CANNOT BE LONGER THAN 72 CHARACTERS",
      }),
    ).toBe(true);
  });

  it("só a mensagem, sem status nem código, NÃO basta (não tratamos qualquer texto)", () => {
    expect(
      erroDeSenhaLongaDoServidor({
        message: "Password cannot be longer than 72 characters",
      }),
    ).toBe(false);
  });

  it("outro 400 validation_failed (sem a mensagem do teto) NÃO é reconhecido", () => {
    expect(
      erroDeSenhaLongaDoServidor({
        status: 400,
        code: "validation_failed",
        message: "Signup requires a valid password",
      }),
    ).toBe(false);
    expect(
      erroDeSenhaLongaDoServidor({ status: 400, code: "validation_failed" }),
    ).toBe(false);
  });

  it("400 com 'longer' mas SEM 'than' (outra frase de tamanho) NÃO é reconhecido", () => {
    expect(
      erroDeSenhaLongaDoServidor({
        status: 400,
        code: "validation_failed",
        message: "Request took longer to process",
      }),
    ).toBe(false);
    expect(
      erroDeSenhaLongaDoServidor({
        status: 400,
        message: "Email is longer",
      }),
    ).toBe(false);
  });

  it("outro status com a mesma frase e sem o código validation_failed NÃO é reconhecido", () => {
    expect(
      erroDeSenhaLongaDoServidor({
        status: 500,
        message: "Password cannot be longer than 72 characters",
      }),
    ).toBe(false);
  });

  it("mensagem ausente, nula ou não-texto não quebra", () => {
    expect(erroDeSenhaLongaDoServidor({ status: 400 })).toBe(false);
    expect(erroDeSenhaLongaDoServidor({ status: 400, message: null })).toBe(
      false,
    );
    expect(erroDeSenhaLongaDoServidor({ status: 400, message: 400 })).toBe(
      false,
    );
    expect(erroDeSenhaLongaDoServidor(null)).toBe(false);
    expect(erroDeSenhaLongaDoServidor(undefined)).toBe(false);
  });
});
