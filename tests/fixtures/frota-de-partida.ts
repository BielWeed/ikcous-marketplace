// @ts-nocheck
/* eslint-disable security/detect-non-literal-require -- teste: os caminhos são da árvore deste repositório. */
/**
 * O que os testes de frota precisam e que NÃO pode depender de quantas lojas há
 * cadastradas (08/12/2026, a 1ª loja da org central quebrou 32 testes que
 * supunham a frota só com IKCOUS e Savy):
 *
 *  1. O PONTO DE PARTIDA: os cadastros reais (lojas.json, canais, politica.json
 *     e os blocos gerados dos workflows) só com as QUATRO DE SEMPRE. É o código
 *     real sobre dado fixo: cadastrar loja nova não muda o que estes testes leem.
 *  2. A GUARDA ESPERADA do segredo de cada assinante, escrita aqui à mão, sem
 *     chamar o gerador (senão o teste só repetiria o gerador): segredo próprio =
 *     a guarda da loja; segredo da org central = a guarda pelo NOME que o passo
 *     que validou a loja gravou, uma linha só para todas as lojas da org.
 */
import { createRequire } from "node:module";
import { fromFileUrl, join } from "https://deno.land/std@0.177.0/path/mod.ts";

const require = createRequire(import.meta.url);
const RAIZ = fromFileUrl(new URL("../..", import.meta.url));
const lojasMod = require(join(RAIZ, "scripts/frota/lojas.cjs"));
const gerador = require(join(RAIZ, "scripts/frota/lojas-nos-workflows.cjs"));

/** Literal de propósito: é o ÚNICO nome que pode ter a guarda por saída de passo
 * (tests/frota_lojas_test.ts confere que é o de org-central.json). */
export const SEGREDO_DA_ORG = "SUPABASE_ACCESS_TOKEN_LOJAS";
export const LOJAS_DE_SEMPRE = Object.freeze([
  "loja",
  "sandbox",
  "ikcous-publicada",
  "savy",
]);
const CANAIS_DE_SEMPRE = Object.freeze([
  "cafkrminfnokvgjqtkle",
  "gnjsrucsmjkajijrakzr",
]);
export const RESERVAS_DE_SEMPRE = Object.freeze([
  "ickous-marketplace.vercel.app",
  "savycollection.vercel.app",
]);

/** Tira do objeto `"<secao>": {` as entradas fora de `manter`, no TEXTO (o
 * formato do arquivo fica igual: há teste que compara byte a byte). */
function semAsOutras(texto: string, secao: string, manter: readonly string[]) {
  const nl = texto.includes("\r\n") ? "\r\n" : "\n";
  const saida: string[] = [];
  let dentro = false;
  let pulando = false;
  for (const l of texto.split(nl)) {
    if (pulando) {
      if (/^ {4}\},?$/.test(l)) pulando = false;
      continue;
    }
    if (l === `  "${secao}": {`) dentro = true;
    else if (dentro && /^ {2}\},?$/.test(l)) {
      dentro = false;
      // a última entrada que ficou perde a vírgula
      if (saida.at(-1) === "    },") saida[saida.length - 1] = "    }";
    } else if (dentro) {
      const abre = l.match(/^ {4}"([^"]+)": \{$/);
      if (abre && !manter.includes(abre[1])) {
        pulando = true;
        continue;
      }
    }
    saida.push(l);
  }
  return saida.join(nl);
}

export const lojasDePartida = (texto: string) =>
  semAsOutras(texto, "lojas", LOJAS_DE_SEMPRE);

export const canaisDePartida = (texto: string) =>
  semAsOutras(texto, "canais", CANAIS_DE_SEMPRE);

/** A política com a lista de reserva só das quatro de sempre e sem os endereços
 * neutros em manutenção (loja que trocou de nome não existe no ponto de
 * partida); o resto é a real. */
export const politicaDePartida = (politica: any) => ({
  ...politica,
  enderecosEsperados: politica.enderecosEsperados.filter(
    (e: any) => e.estado !== "manutencao",
  ),
  enderecosDeReserva: politica.enderecosDeReserva.filter((d: string) =>
    RESERVAS_DE_SEMPRE.includes(d),
  ),
});

export function textoDaPoliticaDePartida(texto: string): string {
  const nl = texto.includes("\r\n") ? "\r\n" : "\n";
  const itens = politicaDePartida(JSON.parse(texto))
    .enderecosDeReserva.map((d: string) => `    "${d}"`)
    .join(`,${nl}`);
  const semManutencao = texto.replace(
    /,\r?\n {4}\{\r?\n {6}"dominio": "[^"]+",\r?\n {6}"estado": "manutencao"\r?\n {4}\}/g,
    "",
  );
  return semManutencao.replace(
    /^ {2}"enderecosDeReserva": \[[^\]]*\]/m,
    `  "enderecosDeReserva": [${nl}${itens}${nl}  ]`,
  );
}

/** O lojas.json bruto (objeto) do ponto de partida. */
export const jsonDePartida = () =>
  JSON.parse(
    lojasDePartida(
      Deno.readTextFileSync(join(RAIZ, "scripts/frota/lojas.json")),
    ),
  );

export const cadastroDePartida = () =>
  lojasMod.validarCadastro(jsonDePartida());

/** Reescreve, numa ÁRVORE TEMPORÁRIA com cópias dos arquivos reais, os três
 * cadastros e os blocos gerados dos workflows no ponto de partida. */
export function gravarPartida(raiz: string): void {
  if (join(raiz, ".") === join(RAIZ, "."))
    throw new Error("gravarPartida só escreve em árvore temporária");
  for (const [rel, partida] of [
    ["scripts/frota/lojas.json", lojasDePartida],
    ["scripts/frota/canais-de-backend.json", canaisDePartida],
    ["scripts/frota/politica.json", textoDaPoliticaDePartida],
  ] as const) {
    const arq = join(raiz, rel);
    Deno.writeTextFileSync(arq, partida(Deno.readTextFileSync(arq)));
  }
  const cad = cadastroDePartida();
  const dir = join(raiz, ".github/workflows");
  for (const e of Deno.readDirSync(dir)) {
    if (!e.isFile || !e.name.endsWith(".yml")) continue;
    const arq = join(dir, e.name);
    const atual = Deno.readTextFileSync(arq);
    const novo = gerador.sincronizar(atual, cad);
    if (novo !== atual) Deno.writeTextFileSync(arq, novo);
  }
}

/**
 * O conferir-frota (com o que ele importa) numa árvore temporária com os
 * cadastros no ponto de partida: ele lê o politica.json e o lojas.json que estão
 * AO LADO dele. É o mesmo código, byte a byte; quem usa importa ou roda o
 * `script` devolvido. A pasta some no fim do arquivo de teste.
 */
export function conferirFrotaNaPartida() {
  const dir = Deno.makeTempDirSync({ prefix: "conferir-partida-" });
  for (const rel of [
    "scripts/frota/conferir-frota.mjs",
    "scripts/frota/conferir-email-hook.mjs",
    "scripts/frota/lojas.cjs",
    "scripts/frota/lojas.json",
    "scripts/frota/org-central.cjs",
    "scripts/frota/org-central.json",
    "scripts/frota/canais-de-backend.json",
    "scripts/frota/politica.json",
    "scripts/publicacao/login-da-loja-regras.cjs",
  ]) {
    Deno.mkdirSync(join(dir, rel, ".."), { recursive: true });
    Deno.copyFileSync(join(RAIZ, rel), join(dir, rel));
  }
  Deno.mkdirSync(join(dir, ".github/workflows"), { recursive: true });
  gravarPartida(dir);
  globalThis.addEventListener("unload", () => {
    Deno.removeSync(dir, { recursive: true });
  });
  return { script: join(dir, "scripts/frota/conferir-frota.mjs") };
}

// --------------------------------------------------------- a guarda esperada

/** `<guarda> && secrets.<NOME>` do segredo desta assinante. `passo` é o id do
 * passo que validou a loja (`loja`; `alvo` em publicar-functions). */
const guardaESegredo = (l: any, passo: string) =>
  l.segredoDoToken === SEGREDO_DA_ORG
    ? `steps.${passo}.outputs.segredo == '${SEGREDO_DA_ORG}' && secrets.${SEGREDO_DA_ORG}`
    : `inputs.projeto == '${l.projeto}' && secrets.${l.segredoDoToken}`;

/** O `env:` de segredos do passo: `{ NOME: "${{ … }}" }`, um por NOME distinto. */
export const envDosSegredos = (assinantes: any[]): Record<string, string> =>
  Object.fromEntries(
    assinantes.map((l) => [
      l.segredoDoToken,
      `\${{ ${guardaESegredo(l, "loja")} || '' }}`,
    ]),
  );

/** A cadeia única de publicar-functions: um elo por NOME distinto, na ordem. */
export function cadeiaDosSegredos(assinantes: any[]): string {
  const elos = new Map(
    assinantes.map((l) => [l.segredoDoToken, guardaESegredo(l, "alvo")]),
  );
  return `SUPABASE_ACCESS_TOKEN: \${{ ${[...elos.values()].join(" || ")} || '' }}`;
}
