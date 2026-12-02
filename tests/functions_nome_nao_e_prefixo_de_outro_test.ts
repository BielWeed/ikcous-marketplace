// @ts-nocheck
/**
 * Nenhum nome de edge function pode ser prefixo do nome de OUTRA.
 *
 * POR QUE ESTE ARQUIVO EXISTE: a prova do canário da frota lê, do TÍTULO de um
 * run do GitHub, quais functions foram publicadas. O GitHub corta título
 * comprido no meio de um nome. Se o pedaço que sobrou for exatamente o nome de
 * OUTRA function real (ex.: `send-push` cortado de `send-push-lote`), a prova
 * contaria como publicada uma function que não subiu. Isso só é impossível
 * enquanto nenhuma pasta de supabase/functions/ for prefixo do nome de outra.
 * Hoje nenhuma é; este teste trava isso para o dia em que alguém criar uma
 * function nova com nome "parecido".
 *
 * Se ele falhar: renomeie a function nova (ou a antiga) para que nenhum nome
 * comece com o outro — não relaxe o teste.
 */
import { fromFileUrl } from "https://deno.land/std@0.177.0/path/mod.ts";
import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";

const FUNCTIONS = fromFileUrl(
  new URL("../supabase/functions", import.meta.url),
);

/**
 * Pares [curto, longo] em que `curto` é prefixo estrito de `longo`.
 * Função pura: recebe a lista, para ser testada com nomes sintéticos.
 */
function paresComPrefixo(nomes: string[]): Array<[string, string]> {
  const pares: Array<[string, string]> = [];
  for (const a of nomes) {
    for (const b of nomes) {
      if (a !== b && b.startsWith(a)) pares.push([a, b]);
    }
  }
  return pares;
}

function explicar(pares: Array<[string, string]>): string {
  const lista = pares.map(([a, b]) => `"${a}" é prefixo de "${b}"`).join("; ");
  const porque = [
    "A prova do canário lê as functions publicadas do título do run do",
    "GitHub, que corta no meio: o pedaço cortado de uma viraria o nome da",
    "outra e contaria como publicada uma function que não subiu.",
    "Renomeie uma delas.",
  ].join(" ");
  return `${lista}. ${porque}`;
}

/** Pastas de supabase/functions/ que são function: sem `_` e com index.ts. */
async function nomesDasFunctions(): Promise<string[]> {
  const nomes: string[] = [];
  for await (const e of Deno.readDir(FUNCTIONS)) {
    if (!e.isDirectory || e.name.startsWith("_")) continue;
    try {
      await Deno.stat(`${FUNCTIONS}/${e.name}/index.ts`);
    } catch (erro) {
      if (erro instanceof Deno.errors.NotFound) continue; // pasta sem index
      throw erro;
    }
    nomes.push(e.name);
  }
  return nomes.sort();
}

Deno.test("functions: a lista de nomes não é vazia (o teste não passa vazio por engano)", async () => {
  const nomes = await nomesDasFunctions();
  assert(
    nomes.length >= 10,
    `achei só ${nomes.length} function(s) em supabase/functions/: ${nomes.join(", ")}`,
  );
});

Deno.test("functions: nenhum nome de function do repositório é prefixo do nome de outra", async () => {
  const nomes = await nomesDasFunctions();
  const pares = paresComPrefixo(nomes);
  assertEquals(pares, [], explicar(pares));
});

Deno.test("functions: a guarda pega prefixo de verdade, mesmo sobre a lista real", async () => {
  const nomes = await nomesDasFunctions();
  const pares = paresComPrefixo([...nomes, `${nomes[0]}-lote`]);
  assert(
    pares.some(([a, b]) => a === nomes[0] && b === `${nomes[0]}-lote`),
    `a guarda não apontou o par injetado: ${JSON.stringify(pares)}`,
  );
});

Deno.test("paresComPrefixo: prefixo vira par; nomes sem prefixo passam", () => {
  assertEquals(paresComPrefixo(["send-push", "send-push-lote"]), [
    ["send-push", "send-push-lote"],
  ]);
  // sem separador também conta: o corte do GitHub não respeita hífen
  assertEquals(paresComPrefixo(["criar", "criar-pagamento", "outra"]), [
    ["criar", "criar-pagamento"],
  ]);
  // só compartilhar começo não basta: nenhum é prefixo inteiro do outro
  assertEquals(
    paresComPrefixo(["send-order-confirmation", "send-order-whatsapp"]),
    [],
  );
  assertEquals(paresComPrefixo([]), []);
  assertEquals(paresComPrefixo(["unica"]), []);
});
