// @ts-nocheck
/* eslint-disable security/detect-object-injection -- teste: as chaves são o SHA e caminhos constantes do próprio arquivo. */
/**
 * scripts/frota/orquestrador/job/pausa-do-login.mjs — a pausa depois do
 * canário que o job da frota RECALCULA da versão (SPEC-T6-FROTA-NO-JOB-01-12,
 * invariante 16, tarefa T6h; achado A7).
 *
 * O QUE ESTES TESTES MEDEM:
 *  - a versão que muda `send-otp-email` pausa com ["send-otp-email"] SEM
 *    input nenhum (nada de fora entra; chave a mais = erro);
 *  - a versão que não muda nenhuma function do login = null;
 *  - a régua é a de functionsDaRelease (o fecho de importações e o
 *    verify_jwt do config.toml), e a lista do login é FUNCTIONS_DE_LOGIN —
 *    as duas importadas, nunca copiadas;
 *  - lista ilegível (funcoesDoSha ausente, vazia, com item que não é nome,
 *    leitor que devolve outra coisa ou lança) = ERRO, nunca null (null
 *    significaria "não pausa o login").
 *
 * Tudo em memória: as árvores de cada SHA são objetos; nenhum git, rede ou
 * disco.
 */
import {
  assertEquals,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { FUNCTIONS_DE_LOGIN } from "../scripts/frota/orquestrador/functions.mjs";
import { pausaDoLogin } from "../scripts/frota/orquestrador/job/pausa-do-login.mjs";

const SHA = "1".repeat(40);
const ANTERIOR = "2".repeat(40);
const OTP = "send-otp-email";
const AUTH = "auth-send-email";
const PAGAR = "criar-pagamento";
const TODAS = [PAGAR, AUTH, OTP];

const CONFIG = `[functions."${OTP}"]\nverify_jwt = false\n\n[functions."${AUTH}"]\nverify_jwt = false\n`;

/** As árvores dos dois SHAs; `mudar` troca arquivos só no SHA da versão. */
function arvores({ mudar = [], config = CONFIG } = {}) {
  const base = {
    "supabase/config.toml": CONFIG,
    [`supabase/functions/${OTP}/index.ts`]:
      'import { email } from "../_shared/email.ts";\nexport const otp = email;\n',
    [`supabase/functions/${AUTH}/index.ts`]: "export const auth = 1;\n",
    [`supabase/functions/${PAGAR}/index.ts`]: "export const pagar = 1;\n",
    "supabase/functions/_shared/email.ts": "export const email = 1;\n",
  };
  const nova = { ...base, "supabase/config.toml": config };
  for (const [c, v] of mudar) nova[c] = v;
  return { [ANTERIOR]: base, [SHA]: nova };
}

const leitor = (a) => (sha, c) => a[sha]?.[c] ?? null;

const pausa = (opcoes, extra = {}) =>
  pausaDoLogin({
    sha: SHA,
    shaAnterior: ANTERIOR,
    funcoesDoSha: TODAS,
    lerArquivoNoSha: leitor(arvores(opcoes)),
    ...extra,
  });

// ------------------------------------------------------------ o que pausa

Deno.test("versão que muda send-otp-email = ['send-otp-email'], sem input nenhum", () => {
  assertEquals(
    pausa({
      mudar: [
        [`supabase/functions/${OTP}/index.ts`, "export const otp = 2;\n"],
      ],
    }),
    [OTP],
  );
});

Deno.test("versão que não muda nenhuma function do login = null (mesmo mudando outra)", () => {
  assertEquals(pausa(), null);
  assertEquals(
    pausa({
      mudar: [
        [`supabase/functions/${PAGAR}/index.ts`, "export const pagar = 2;\n"],
      ],
    }),
    null,
  );
});

Deno.test("as duas do login mudando = as duas, na ordem de funcoesDoSha; a que não é do login fica de fora", () => {
  assertEquals(
    pausa({
      mudar: [
        [`supabase/functions/${OTP}/index.ts`, "export const otp = 2;\n"],
        [`supabase/functions/${AUTH}/index.ts`, "export const auth = 2;\n"],
        [`supabase/functions/${PAGAR}/index.ts`, "export const pagar = 2;\n"],
      ],
    }),
    [AUTH, OTP],
  );
});

Deno.test("a régua é a de functionsDaRelease: _shared importado pelo send-otp-email pausa; verify_jwt mudado também", () => {
  assertEquals(
    pausa({
      mudar: [
        ["supabase/functions/_shared/email.ts", "export const email = 2;\n"],
      ],
    }),
    [OTP],
  );
  assertEquals(
    pausa({
      config: `[functions."${OTP}"]\nverify_jwt = true\n\n[functions."${AUTH}"]\nverify_jwt = false\n`,
    }),
    [OTP],
  );
});

Deno.test("a lista do login é FUNCTIONS_DE_LOGIN (importada): cada nome dela, mudado sozinho, pausa só ele", () => {
  for (const nome of FUNCTIONS_DE_LOGIN) {
    const a = arvores();
    a[ANTERIOR][`supabase/functions/${nome}/index.ts`] =
      "export const v = 1;\n";
    a[SHA][`supabase/functions/${nome}/index.ts`] = "export const v = 2;\n";
    assertEquals(
      pausaDoLogin({
        sha: SHA,
        shaAnterior: ANTERIOR,
        funcoesDoSha: [PAGAR, ...FUNCTIONS_DE_LOGIN],
        lerArquivoNoSha: leitor(a),
      }),
      [nome],
    );
  }
});

Deno.test("function do login NOVA nesta versão (não existia no SHA anterior) pausa", () => {
  const a = arvores();
  delete a[ANTERIOR][`supabase/functions/${OTP}/index.ts`];
  assertEquals(
    pausaDoLogin({
      sha: SHA,
      shaAnterior: ANTERIOR,
      funcoesDoSha: TODAS,
      lerArquivoNoSha: leitor(a),
    }),
    [OTP],
  );
});

// ------------------------------------------------ nada de fora decide

Deno.test("sem input: chave a mais (login conferido, depois do canário, a lista pronta) = erro, nunca muda o resultado", () => {
  const muda = {
    mudar: [[`supabase/functions/${OTP}/index.ts`, "export const otp = 2;\n"]],
  };
  for (const extra of [
    { loginConferido: true },
    { depoisDoCanario: true },
    { pausarDepoisDoCanario: null },
    { functions: [] },
  ])
    assertThrows(() => pausa(muda, extra), Error, "pausaDoLogin");
});

// --------------------------------------------------- falha fechada

Deno.test("lista ilegível = erro, nunca null", () => {
  const muda = arvores({
    mudar: [[`supabase/functions/${OTP}/index.ts`, "export const otp = 2;\n"]],
  });
  const com =
    (funcoesDoSha, lerArquivoNoSha = leitor(muda)) =>
    () =>
      pausaDoLogin({
        sha: SHA,
        shaAnterior: ANTERIOR,
        funcoesDoSha,
        lerArquivoNoSha,
      });
  // funcoesDoSha ausente, que não é lista, vazia, ou com item que não é nome
  for (const ruim of [
    undefined,
    null,
    "send-otp-email",
    {},
    [],
    [OTP, null],
    [OTP, ""],
    [OTP, 7],
  ])
    assertThrows(
      com(ruim),
      Error,
      undefined,
      `funcoesDoSha ${JSON.stringify(ruim)}`,
    );
  // leitor que devolve outra coisa que texto/null, ou que lança
  assertThrows(
    com(TODAS, () => 42),
    Error,
  );
  assertThrows(
    com(TODAS, () => {
      throw new Error("git caiu");
    }),
    Error,
    "git caiu",
  );
  // sem leitor (undefined cairia no padrão do `com`: null é a ausência aqui)
  assertThrows(com(TODAS, null), Error, "lerArquivoNoSha");
});

Deno.test("sha ou shaAnterior fora de 40 hex = erro (o de functionsDaRelease)", () => {
  assertThrows(
    () =>
      pausaDoLogin({
        sha: "abc",
        shaAnterior: ANTERIOR,
        funcoesDoSha: TODAS,
        lerArquivoNoSha: leitor(arvores()),
      }),
    Error,
    "40 hex",
  );
  assertThrows(
    () =>
      pausaDoLogin({
        sha: SHA,
        shaAnterior: undefined,
        funcoesDoSha: TODAS,
        lerArquivoNoSha: leitor(arvores()),
      }),
    Error,
    "40 hex",
  );
});
