// @ts-nocheck
/**
 * O TETO DE TAMANHO DOS WORKFLOWS (02/12/2026).
 *
 * O GitHub NÃO INICIA runs de um arquivo de workflow acima de 500 KB (docs.github.com,
 * "Actions limits"). Não há erro no PR: o workflow simplesmente para de rodar. Para o
 * `rpc-ci.yml` isso é o job que PROVA o dinheiro: um PR de migration mexeria em dinheiro e a
 * prova nem apareceria (e, como o check some em vez de ficar vermelho, parece verde).
 *
 * Hoje (02/12/2026) o `rpc-ci.yml` tem ~293 KB e cresce uma prova nova (4 linhas) por
 * migration/ficha, e os caminhos dos gatilhos (`on.pull_request.paths` e `on.push.paths`,
 * ~40 KB cada, a mesma lista duas vezes) crescem junto:
 *   01/11/2026 136 KB -> 15/11 197 KB -> 29/11 286 KB -> 02/12 293 KB.
 * Média de novembro ~5 KB/dia (picos de ~16 KB/dia nos "trens"): os 450 KB chegam em
 * ~janeiro/2027, e os 500 KB uns dias depois.
 *
 * DOIS DEGRAUS, os dois em bytes (1 KB = 1.000 bytes, o jeito mais apertado de ler o "500 KB"
 * da doc, que não diz se é 1.000 ou 1.024):
 *   - 400.000: AVISO. O teste passa, mas escreve um aviso na tela do CI. É hora de planejar
 *     a divisão.
 *   - 450.000: ESTOURO. O teste FALHA e barra o PR. A folga de 50 KB até o limite do GitHub
 *     é o tempo de dividir o arquivo sem pressa, SEM perder prova (o conjunto de provas
 *     rodadas antes e depois da divisão tem de ser o mesmo).
 *
 * Vale para TODOS os workflows da pasta: o risco é o mesmo, e o `rpc-ci.yml` é só o único
 * que está perto.
 *
 * O que NÃO é este teste: ele não divide nada e não diz qual prova é de qual área. Só impede
 * que o limite chegue sem ninguém ver.
 */
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";

const PASTA = new URL("../.github/workflows/", import.meta.url);

const AVISO_EM_BYTES = 400_000;
const ESTOURO_EM_BYTES = 450_000;
const LIMITE_DO_GITHUB_EM_BYTES = 500_000;

type Nivel = "ok" | "aviso" | "estouro";

function classificar(bytes: number): Nivel {
  if (bytes >= ESTOURO_EM_BYTES) return "estouro";
  if (bytes >= AVISO_EM_BYTES) return "aviso";
  return "ok";
}

const emKb = (bytes: number) => `${(bytes / 1000).toFixed(1)} KB`;

/** Mede cada `.yml`/`.yaml` da pasta EM BYTES do arquivo (não em letras: acento conta 2). */
function medirPasta(pasta: URL): { nome: string; bytes: number }[] {
  const medidas = [];
  for (const e of Deno.readDirSync(pasta)) {
    if (!e.isFile || !/\.ya?ml$/.test(e.name)) continue;
    medidas.push({
      nome: e.name,
      bytes: Deno.readFileSync(new URL(e.name, pasta)).length,
    });
  }
  return medidas.sort((a, b) => a.nome.localeCompare(b.nome));
}

/** Transforma as medidas em texto: o que falha o teste e o que só avisa. */
function relatorio(medidas: { nome: string; bytes: number }[]) {
  const falhas: string[] = [];
  const avisos: string[] = [];
  for (const { nome, bytes } of medidas) {
    const n = classificar(bytes);
    if (n === "ok") continue;
    const onde = `.github/workflows/${nome}`;
    const faltam = LIMITE_DO_GITHUB_EM_BYTES - bytes;
    const folga =
      faltam > 0
        ? `faltam ${emKb(faltam)} para o limite de 500 KB`
        : `JÁ PASSOU do limite de 500 KB em ${emKb(-faltam)}`;
    const oQueFazer =
      "O GitHub não inicia runs de workflow acima de 500 KB: o job para de rodar sem aviso " +
      "e a prova some em vez de ficar vermelha. Divida o arquivo em dois workflows ANTES de " +
      "chegar lá (ou mova trecho comum para workflow reutilizável/ação composta), sem perder " +
      "nenhuma prova: compare a lista de provas (nome do passo e arquivo rodado) antes e " +
      "depois. Cuidado: dividir muda o NOME do check, e o ruleset/branch protection do " +
      "repositório exige o nome antigo; e os testes tests/*_test.ts que leem o arquivo " +
      "por texto precisam apontar para o arquivo novo.";
    if (n === "estouro") {
      falhas.push(
        `${onde} tem ${emKb(bytes)} (teto do projeto: ${emKb(ESTOURO_EM_BYTES)}; ${folga}). ${oQueFazer}`,
      );
    } else {
      avisos.push(
        `${onde} tem ${emKb(bytes)} (aviso a partir de ${emKb(AVISO_EM_BYTES)}; ${folga}). Planeje a divisão agora; o teste passa a falhar em ${emKb(ESTOURO_EM_BYTES)}. ${oQueFazer}`,
      );
    }
  }
  return { falhas, avisos };
}

Deno.test("classificar: as bordas dos dois degraus (399.999 / 400.000 / 449.999 / 450.000)", () => {
  assertEquals(classificar(0), "ok");
  assertEquals(classificar(AVISO_EM_BYTES - 1), "ok");
  assertEquals(classificar(AVISO_EM_BYTES), "aviso");
  assertEquals(classificar(ESTOURO_EM_BYTES - 1), "aviso");
  assertEquals(classificar(ESTOURO_EM_BYTES), "estouro");
  assertEquals(classificar(LIMITE_DO_GITHUB_EM_BYTES + 1), "estouro");
});

Deno.test("a folga até o limite do GitHub existe (o teto do projeto fica ABAIXO dos 500 KB)", () => {
  assert(AVISO_EM_BYTES < ESTOURO_EM_BYTES);
  assert(ESTOURO_EM_BYTES + 40_000 <= LIMITE_DO_GITHUB_EM_BYTES);
});

Deno.test("relatorio: abaixo de 400 KB não diz nada; de 400 a 450 KB só avisa; 450 KB falha", () => {
  const nada = relatorio([{ nome: "a.yml", bytes: 399_999 }]);
  assertEquals(nada, { falhas: [], avisos: [] });

  const aviso = relatorio([{ nome: "rpc-ci.yml", bytes: 420_000 }]);
  assertEquals(aviso.falhas.length, 0);
  assertEquals(aviso.avisos.length, 1);
  assertStringIncludes(aviso.avisos[0], ".github/workflows/rpc-ci.yml");
  assertStringIncludes(aviso.avisos[0], "420.0 KB");
  assertStringIncludes(aviso.avisos[0], "faltam 80.0 KB");

  const falha = relatorio([{ nome: "rpc-ci.yml", bytes: 450_000 }]);
  assertEquals(falha.avisos.length, 0);
  assertEquals(falha.falhas.length, 1);
  assertStringIncludes(falha.falhas[0], "Divida o arquivo em dois workflows");
  assertStringIncludes(falha.falhas[0], "sem perder");

  // Já passou do limite: a mensagem diz isso, não "faltam -10 KB".
  const passou = relatorio([{ nome: "rpc-ci.yml", bytes: 510_000 }]);
  assertStringIncludes(
    passou.falhas[0],
    "JÁ PASSOU do limite de 500 KB em 10.0 KB",
  );
});

Deno.test("relatorio: um arquivo grande não esconde o outro (cada um tem a sua linha)", () => {
  const r = relatorio([
    { nome: "pequeno.yml", bytes: 10_000 },
    { nome: "perto.yml", bytes: 410_000 },
    { nome: "estourado.yml", bytes: 460_000 },
  ]);
  assertEquals(r.avisos.length, 1);
  assertEquals(r.falhas.length, 1);
  assertStringIncludes(r.avisos[0], "perto.yml");
  assertStringIncludes(r.falhas[0], "estourado.yml");
});

Deno.test("medirPasta: lê o arquivo de verdade, em BYTES (acento conta 2) e ignora o que não é yaml", () => {
  const dir = Deno.makeTempDirSync();
  try {
    // "ê" ocupa 2 bytes em UTF-8: 10 letras viram 20 bytes.
    Deno.writeTextFileSync(`${dir}/acento.yml`, "ê".repeat(10));
    Deno.writeTextFileSync(`${dir}/outro.yaml`, "abc");
    Deno.writeTextFileSync(`${dir}/leia-me.md`, "x".repeat(900_000));
    Deno.mkdirSync(`${dir}/pasta.yml`);
    const m = medirPasta(new URL(`file:///${dir.replaceAll("\\", "/")}/`));
    assertEquals(m, [
      { nome: "acento.yml", bytes: 20 },
      { nome: "outro.yaml", bytes: 3 },
    ]);
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});

Deno.test("de ponta a ponta: um workflow de 460 KB numa pasta de verdade FALHA; de 410 KB só avisa", () => {
  const dir = Deno.makeTempDirSync();
  try {
    Deno.writeTextFileSync(`${dir}/ok.yml`, "name: x\n");
    Deno.writeTextFileSync(`${dir}/perto.yml`, "#".repeat(410_000));
    Deno.writeTextFileSync(`${dir}/estourado.yml`, "#".repeat(460_000));
    const r = relatorio(
      medirPasta(new URL(`file:///${dir.replaceAll("\\", "/")}/`)),
    );
    assertEquals(r.falhas.length, 1);
    assertEquals(r.avisos.length, 1);
    assertStringIncludes(r.falhas[0], "estourado.yml");
    assertStringIncludes(r.avisos[0], "perto.yml");
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});

Deno.test("OS WORKFLOWS DO REPOSITÓRIO cabem abaixo do teto (o rpc-ci.yml prova o dinheiro)", () => {
  const medidas = medirPasta(PASTA);

  // Contra "check ausente tem cara de check verde": se a leitura da pasta devolvesse vazio
  // (caminho errado, glob quebrado), o teste passaria sem medir nada.
  const rpc = medidas.find((m) => m.nome === "rpc-ci.yml");
  assert(
    rpc,
    "rpc-ci.yml não foi medido: a leitura da pasta de workflows está errada",
  );
  assert(
    rpc.bytes > 100_000,
    `rpc-ci.yml com ${rpc.bytes} bytes: leitura suspeita`,
  );
  assert(
    medidas.length >= 15,
    `só ${medidas.length} workflows lidos: leitura suspeita`,
  );

  const { falhas, avisos } = relatorio(medidas);
  for (const a of avisos) {
    // Anotação do GitHub: aparece no resumo da rodada, não só no meio do log.
    console.log(`::warning file=${a.split(" ")[0]}::${a}`);
  }
  assertEquals(falhas, [], falhas.join("\n"));
});
