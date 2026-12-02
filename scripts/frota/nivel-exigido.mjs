#!/usr/bin/env node
/* eslint-disable security/detect-non-literal-fs-filename -- lê e grava só arquivos fixos do repositório (supabase/migrations, scripts/frota/politica.json, src/hospedagem/nivel-exigido.json); nenhum caminho vem de entrada externa. */
/**
 * nivel-exigido.mjs — o NÍVEL de banco que esta versão do código exige (lote Q, Q7, 02/12/2026).
 *
 * POR QUE EXISTE: a válvula de nível (futura) precisa comparar "o que o banco da loja já aplicou"
 * (public.nivel_do_banco(), o MAIOR número de migration aplicada) com "o que este código exige". Este
 * arquivo produz o segundo número, a partir do que está commitado: o maior número de migration que
 * CONTA para a release. O número fica gravado em src/hospedagem/nivel-exigido.json, onde o porteiro vai lê-lo.
 * Nada consome o JSON ainda: este arquivo nasce desligado.
 *
 * O QUE CONTA (a mesma régua do portão de publicação, scripts/frota/publicar-release.mjs):
 *   - só o ARQUIVO `<13 ou 14 dígitos>_<nome>.sql` direto em supabase/migrations (RE_MIGRATION de lá, copiada);
 *   - NÃO conta rollback: `rollback-manual-*.sql` não começa com o número, logo não casa o padrão;
 *   - NÃO conta supabase/migrations/_arquivadas/: é pasta, e o nome dela não casa o padrão;
 *   - NÃO conta as versões de politica.json migrationsForaDaRelease (migração que se aplica à parte, loja por
 *     loja): se contassem, a válvula exigiria de toda loja uma migração que a release não aplica;
 *   - nome fora do padrão (sem número, número de 12 ou 15 dígitos, sem .sql, subpasta) é IGNORADO, como em
 *     migrationsDaRelease(): é o que o portão faz hoje. O CLI do Supabase ignoraria o mesmo arquivo? Não
 *     necessariamente (ele só pede `<número>_<nome>.sql`, e este padrão é mais estrito); a régua que vale
 *     aqui é a do portão, para os dois nunca discordarem.
 *   - o MAIOR é pelo valor NUMÉRICO (BigInt), não pelo texto: versões de 13 e de 14 dígitos coexistem no
 *     repositório (2026110000000_*.sql), e no texto "9..." venceria "1...".
 *   - pasta sem nenhuma migration que conte LANÇA erro: nível 0 por engano deixaria passar toda loja.
 *
 * Uso:
 *   node scripts/frota/nivel-exigido.mjs              imprime o número calculado
 *   node scripts/frota/nivel-exigido.mjs --escrever   grava o número em src/hospedagem/nivel-exigido.json
 *   node scripts/frota/nivel-exigido.mjs --conferir   compara o JSON com o cálculo: sai 1 se estiver velho
 *                                                     (migration nova entrou sem rodar --escrever)
 * Saída: 0 ok; 1 JSON desatualizado/ilegível ou cálculo impossível; 2 uso errado.
 */
import { readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, "..", "..");
const PASTA_MIGRATIONS = path.join(RAIZ, "supabase", "migrations");
const ARQUIVO_POLITICA = path.join(AQUI, "politica.json");
const ARQUIVO_JSON = path.join(RAIZ, "src", "hospedagem", "nivel-exigido.json");

/** A mesma de scripts/frota/publicar-release.mjs (RE_MIGRATION): se uma mudar, a outra muda junto. */
export const RE_MIGRATION = /^(\d{13,14})_[^/]+\.sql$/;
const RE_VERSAO = /^\d{13,14}$/;

const USO = [
  "Uso:",
  "  node scripts/frota/nivel-exigido.mjs              imprime o nível exigido",
  "  node scripts/frota/nivel-exigido.mjs --escrever   grava src/hospedagem/nivel-exigido.json",
  "  node scripts/frota/nivel-exigido.mjs --conferir   sai 1 se o JSON não bate com supabase/migrations",
].join("\n");

/** As versões de migrationsForaDaRelease: aceita texto ("2026…") ou o objeto de politica.json ({ versao }). */
function versoesForaDaRelease(foraDaRelease) {
  if (foraDaRelease === undefined || foraDaRelease === null) return new Set();
  if (!Array.isArray(foraDaRelease))
    throw new Error("foraDaRelease precisa ser uma lista");
  const versoes = new Set();
  for (const item of foraDaRelease) {
    const versao = typeof item === "string" ? item : item?.versao;
    // Entrada ilegível NÃO é ignorada: ela deixaria de excluir, e o nível exigido subiria sem aviso.
    if (typeof versao !== "string" || !RE_VERSAO.test(versao))
      throw new Error(
        `foraDaRelease: versão inválida ${JSON.stringify(versao)} (esperado 13 ou 14 dígitos)`,
      );
    versoes.add(versao);
  }
  return versoes;
}

/**
 * Função PURA. `arquivos`: os nomes (só o nome, como readdir devolve) do que há em supabase/migrations,
 * pastas e rollbacks inclusos. `foraDaRelease`: as versões que ficam fora (texto ou { versao }).
 * Devolve o MAIOR número de migration que conta, como Number (14 dígitos cabem com folga em 2^53).
 * LANÇA se nada conta: nunca devolve 0.
 */
export function calcularNivelExigido({ arquivos, foraDaRelease } = {}) {
  if (!Array.isArray(arquivos))
    throw new Error("arquivos precisa ser uma lista de nomes");
  const fora = versoesForaDaRelease(foraDaRelease);
  let maior = null;
  for (const nome of arquivos) {
    if (typeof nome !== "string") continue;
    const m = RE_MIGRATION.exec(nome);
    if (!m || fora.has(m[1])) continue;
    const valor = BigInt(m[1]);
    if (maior === null || valor > maior) maior = valor;
  }
  if (maior === null)
    throw new Error(
      "nenhuma migration conta (pasta vazia, só rollback/_arquivadas ou tudo em migrationsForaDaRelease): não existe nível exigido",
    );
  if (maior <= 0n)
    throw new Error(`nível exigido ${maior} inválido: precisa ser maior que 0`);
  return Number(maior);
}

/** O texto exato do arquivo (formato do biome: 2 espaços, newline final). Mínimo de bytes: o porteiro vai importá-lo. */
export function serializarNivel(nivel) {
  if (!Number.isSafeInteger(nivel) || nivel <= 0)
    throw new Error(`nível inválido: ${nivel}`);
  return `${JSON.stringify({ nivel }, null, 2)}\n`;
}

/** Lê o `nivel` de um texto de JSON. LANÇA se não for objeto com `nivel` inteiro positivo. */
export function lerNivelDoJson(texto) {
  let j;
  try {
    j = JSON.parse(texto);
  } catch (e) {
    throw new Error(`JSON ilegível (${e.message})`);
  }
  if (
    j === null ||
    typeof j !== "object" ||
    !Number.isSafeInteger(j.nivel) ||
    j.nivel <= 0
  )
    throw new Error('o JSON não tem "nivel" inteiro maior que 0');
  return j.nivel;
}

/**
 * Conferência: o JSON gravado é o cálculo de agora? Devolve { ok, calculado, gravado?, motivo? }.
 * `texto` = conteúdo do JSON, ou null se o arquivo não existe. Nunca lança por JSON ruim: JSON ruim = não ok.
 */
export function conferirNivel({ calculado, texto }) {
  if (texto === null || texto === undefined)
    return { ok: false, calculado, motivo: "o arquivo do nível não existe" };
  let gravado;
  try {
    gravado = lerNivelDoJson(texto);
  } catch (e) {
    return { ok: false, calculado, motivo: e.message };
  }
  if (gravado !== calculado)
    return {
      ok: false,
      calculado,
      gravado,
      motivo: `o JSON diz ${gravado} e supabase/migrations diz ${calculado}`,
    };
  return { ok: true, calculado, gravado };
}

export function lerArgumentos(argv) {
  const modos = argv.filter((a) => a === "--escrever" || a === "--conferir");
  const resto = argv.filter((a) => a !== "--escrever" && a !== "--conferir");
  if (resto.length) throw new Error(`argumento desconhecido: ${resto[0]}`);
  if (modos.length > 1)
    throw new Error("--escrever e --conferir não andam juntos");
  return { modo: modos[0]?.slice(2) ?? "imprimir" };
}

/**
 * O comando, sem tocar o disco: `deps` = { listarMigrations(), lerPolitica(), lerJson() → texto|null, escreverJson(texto) }.
 * Devolve { codigo, saida[], erros[] }.
 */
export function executar(argv, deps) {
  let a;
  try {
    a = lerArgumentos(argv);
  } catch (e) {
    return { codigo: 2, saida: [], erros: [e.message, USO] };
  }
  let calculado;
  try {
    calculado = calcularNivelExigido({
      arquivos: deps.listarMigrations(),
      foraDaRelease: deps.lerPolitica()?.migrationsForaDaRelease,
    });
  } catch (e) {
    return {
      codigo: 1,
      saida: [],
      erros: [`nível exigido não calculado: ${e.message}`],
    };
  }
  if (a.modo === "escrever") {
    deps.escreverJson(serializarNivel(calculado));
    return {
      codigo: 0,
      saida: [`nível exigido gravado: ${calculado}`],
      erros: [],
    };
  }
  if (a.modo === "conferir") {
    let texto;
    try {
      texto = deps.lerJson();
    } catch (e) {
      return {
        codigo: 1,
        saida: [],
        erros: [`nível exigido: JSON não lido (${e.message})`],
      };
    }
    const r = conferirNivel({ calculado, texto });
    if (r.ok)
      return {
        codigo: 0,
        saida: [`nível exigido em dia: ${calculado}`],
        erros: [],
      };
    return {
      codigo: 1,
      saida: [],
      erros: [
        `nível exigido DESATUALIZADO: ${r.motivo}.`,
        "Rode: node scripts/frota/nivel-exigido.mjs --escrever (e commite src/hospedagem/nivel-exigido.json).",
      ],
    };
  }
  return { codigo: 0, saida: [String(calculado)], erros: [] };
}

/** As dependências reais: o disco. Só arquivos (não pastas) de supabase/migrations, sem descer em subpasta. */
export function dependenciasReais() {
  return {
    listarMigrations: () =>
      readdirSync(PASTA_MIGRATIONS, { withFileTypes: true })
        .filter((e) => e.isFile())
        .map((e) => e.name),
    lerPolitica: () => JSON.parse(readFileSync(ARQUIVO_POLITICA, "utf8")),
    lerJson: () => {
      try {
        return readFileSync(ARQUIVO_JSON, "utf8");
      } catch (e) {
        if (e?.code === "ENOENT") return null;
        throw e;
      }
    },
    escreverJson: (texto) => {
      // Grava num temporário e renomeia: um processo morto no meio nunca deixa o JSON pela metade.
      const tmp = `${ARQUIVO_JSON}.${process.pid}.tmp`;
      writeFileSync(tmp, texto);
      renameSync(tmp, ARQUIVO_JSON);
    },
  };
}

export function main(argv = process.argv.slice(2), deps = undefined) {
  let r;
  try {
    r = executar(argv, deps ?? dependenciasReais());
  } catch (e) {
    console.error(`nível exigido: erro inesperado: ${e?.message ?? e}`);
    return 1;
  }
  for (const l of r.erros) console.error(l);
  for (const l of r.saida) console.log(l);
  return r.codigo;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  process.exitCode = main();
}
