// @ts-nocheck
/**
 * Toda ação de workflow que recebe segredo está presa a um commit (01/12/2026).
 *
 * Por quê: `uses: actions/checkout@v7` aponta para uma ETIQUETA, e etiqueta se
 * move (ou é movida por quem invade o repositório da ação). A ação roda DENTRO
 * do job, com os segredos do job na mão: uma etiqueta movida lê o token do
 * Supabase. Preso a 40 hex, só roda o código que foi lido. O padrão da casa é
 * `uses: dono/acao@<40 hex> # <etiqueta>` (já era o dos workflows ativar-*,
 * instalar-chave, login-da-loja e do uso de supabase/setup-cli).
 *
 * ESCOPO (lista FIXA, de propósito): os workflows abaixo, que recebem segredo
 * ou `environment`. Arquivo novo NÃO entra sozinho; mas a trava de completude
 * (último teste) reprova qualquer workflow que passe a citar `secrets.`,
 * `secrets:` ou `environment:` sem estar na lista, então um segredo novo nunca
 * chega a uma ação solta. (vigia-de-gasto.yml, de 02/12/2026, entrou na lista
 * ao nascer: o segredo do vigia tem alcance de organização. vigia-do-vigia.yml
 * entrou em 08/12/2026: passou a entregar o token do run a um passo.) Os 6 sem
 * segredo (db-ci, e2e-jornadas, frota-conferir, pwa-ci, rodar-na-nuvem, rpc-ci)
 * seguem por etiqueta: decisão deles, fora desta trava.
 *
 * Regra: TODA linha `uses:` (ação de terceiro ou `actions/*` oficial) tem de ser
 * `dono/acao[/caminho]@<40 hex minúsculo> # <etiqueta>`. Só `./` (ação local,
 * que mora no próprio repositório e não tem o que prender) fica de fora.
 *
 * MUTANTES: o mesmo julgamento roda sobre cópias com um defeito plantado
 * (etiqueta no lugar do SHA, SHA curto, sem comentário, `uses:` novo por
 * etiqueta) e TEM de reprovar cada uma, inclusive em cima do texto REAL de cada
 * workflow coberto.
 */
import { parse } from "https://deno.land/std@0.177.0/encoding/yaml.ts";
import { fromFileUrl, join } from "https://deno.land/std@0.177.0/path/mod.ts";
import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";

const RAIZ = fromFileUrl(new URL("..", import.meta.url));
const PASTA = join(RAIZ, ".github/workflows");

// Lista FIXA. Mudar aqui é decisão, não varredura.
const COBERTOS = [
  "aplicar-migrations.yml",
  "ativar-email-do-login.yml",
  "ativar-google-do-login.yml",
  "ci.yml",
  "claude-draft.yml",
  "claude.yml",
  "conferir-banco-da-loja.yml",
  "frota.yml",
  "instalar-chave-da-loja.yml",
  "login-da-loja.yml",
  "medir-auth-da-loja.yml",
  "medir-token-da-org.yml",
  "objetos-da-frota.yml",
  "publicar-functions.yml",
  "vigia-de-gasto.yml",
  "vigia-do-vigia.yml",
];

const LINHA_USES = /^\s*-?\s*["']?uses["']?\s*:\s*(.*)$/;
const PRESO = /^[\w.-]+\/[\w./-]+@[0-9a-f]{40} # \S.*$/;

/** Cada `uses:` do texto que NÃO é `./` e não está preso ao formato da casa. */
function violacoes(texto: string): string[] {
  const achadas: string[] = [];
  const linhas = texto.split(/\r?\n/);
  linhas.forEach((linha, i) => {
    const m = LINHA_USES.exec(linha);
    if (!m) return;
    const valor = m[1].trim();
    if (valor.startsWith("./")) return;
    if (!PRESO.test(valor)) achadas.push(`linha ${i + 1}: uses: ${valor}`);
  });
  return achadas;
}

/** Quantos `uses` o YAML parseado enxerga (passos + jobs que chamam workflow). */
function usesNoYaml(texto: string): string[] {
  const doc = parse(texto) as { jobs?: Record<string, any> };
  const lista: string[] = [];
  for (const job of Object.values(doc.jobs ?? {})) {
    if (typeof job?.uses === "string") lista.push(job.uses);
    for (const passo of job?.steps ?? [])
      if (typeof passo?.uses === "string") lista.push(passo.uses);
  }
  return lista;
}

// `secrets.X`, `secrets: inherit`, `secrets[...]` ou a chave `environment:`.
const SEGREDO = /\bsecrets\s*[.:[]|^\s*environment\s*:/m;
const detecta = (t: string) => SEGREDO.test(t);

const ler = (nome: string) => Deno.readTextFileSync(join(PASTA, nome));

Deno.test("a lista de workflows cobertos existe e não tem repetido", () => {
  assertEquals(new Set(COBERTOS).size, COBERTOS.length);
  for (const nome of COBERTOS) assert(ler(nome).length > 0, nome);
});

for (const nome of COBERTOS) {
  Deno.test(`${nome}: toda ação está presa a 40 hex, com a etiqueta no comentário`, () => {
    const texto = ler(nome);
    assertEquals(violacoes(texto), []);
    // o que o YAML enxerga tem de bater com o que a varredura de linhas viu:
    // um `uses:` escrito de um jeito que a varredura não pega seria ponto cego
    const noTexto = texto
      .split(/\r?\n/)
      .map((l) => LINHA_USES.exec(l)?.[1])
      .filter((v) => v !== undefined);
    assertEquals(
      usesNoYaml(texto).length,
      noTexto.length,
      `${nome}: o YAML tem um uses: que a varredura de linhas não viu`,
    );
    for (const u of usesNoYaml(texto))
      assert(u.startsWith("./") || /@[0-9a-f]{40}$/.test(u), `${nome}: ${u}`);
  });

  Deno.test(`${nome}: mutante, a primeira ação volta para etiqueta móvel e é reprovada`, () => {
    const real = ler(nome);
    if (usesNoYaml(real).every((u) => u.startsWith("./"))) return; // sem ação externa
    const mutado = real.replace(
      /(uses:\s*[\w./-]+)@[0-9a-f]{40} # [^\r\n]*/,
      "$1@v7",
    );
    assert(mutado !== real, `${nome}: o mutante não mudou nada`);
    assertEquals(violacoes(mutado).length, 1, nome);
  });
}

Deno.test("mutantes do julgamento: cada defeito plantado reprova", () => {
  const SHA = "0123456789abcdef0123456789abcdef01234567";
  const bom = `jobs:\n  a:\n    steps:\n      - uses: actions/checkout@${SHA} # v7\n`;
  assertEquals(violacoes(bom), []);
  const casos: Record<string, string> = {
    "etiqueta no lugar do SHA": bom.replace(SHA, "v7"),
    "ramo móvel": bom.replace(SHA, "main"),
    "SHA curto (39)": bom.replace(SHA, SHA.slice(1)),
    "SHA longo (41)": bom.replace(SHA, `${SHA}0`),
    "SHA em maiúsculas": bom.replace(SHA, SHA.toUpperCase()),
    "sem o comentário da etiqueta": bom.replace(" # v7", ""),
    "comentário vazio": bom.replace("# v7", "#"),
    "uses: novo por etiqueta, entre dois bons": `${bom}      - uses: denoland/setup-deno@v2\n${bom}`,
    "uses: com chave na mesma linha do passo": bom
      .replace("- uses:", "- name: x\n        uses:")
      .replace(SHA, "v7"),
    "imagem docker por etiqueta": `${bom}      - uses: docker://alpine:3.20\n`,
    "uses: entre aspas": bom.replace(
      `actions/checkout@${SHA}`,
      `"actions/checkout@v7"`,
    ),
    "fim de linha CRLF com etiqueta": bom
      .replace(SHA, "v7")
      .replace(/\n/g, "\r\n"),
  };
  for (const [nome, texto] of Object.entries(casos))
    assert(violacoes(texto).length >= 1, `mutante vivo: ${nome}`);
  // e o que NÃO pode reprovar: ação local, SHA correto em CRLF, caminho dentro da ação
  assertEquals(violacoes(`${bom}      - uses: ./.github/actions/x\n`), []);
  assertEquals(violacoes(bom.replace(/\n/g, "\r\n")), []);
  assertEquals(
    violacoes(bom.replace("actions/checkout", "dono/acao/sub/caminho")),
    [],
  );
});

Deno.test("completude: workflow que cita secrets/environment está na lista dos cobertos", () => {
  const todos = [...Deno.readDirSync(PASTA)]
    .filter((e) => e.isFile && /\.ya?ml$/.test(e.name))
    .map((e) => e.name);
  const comSegredo = todos.filter((n) => detecta(ler(n)));
  const fora = comSegredo.filter((n) => !COBERTOS.includes(n));
  assertEquals(
    fora,
    [],
    "workflow com segredo/environment fora da lista de ações presas por SHA: " +
      "prenda as ações e acrescente-o a COBERTOS",
  );
  // o detector enxerga de verdade: um texto com segredo é pego, um sem, não
  assert(detecta("env:\n  T: ${{ secrets.X }}\n"));
  assert(detecta("jobs:\n  a:\n    environment: prod\n"));
  assert(detecta("jobs:\n  a:\n    secrets: inherit\n"));
  assert(!detecta("jobs:\n  a:\n    runs-on: ubuntu-latest\n"));
  // e todo coberto está de fato no diretório
  for (const nome of COBERTOS) assert(todos.includes(nome), nome);
});
