// @ts-nocheck
/* eslint-disable security/detect-object-injection -- teste: as chaves vêm de listas fechadas do próprio arquivo. */
/* eslint-disable security/detect-non-literal-fs-filename -- teste: os caminhos são pastas temporárias criadas aqui (Deno.makeTempDir). */
/**
 * scripts/frota/orquestrador/job/artefato.mjs, `lerManifesto` — o leitor ÚNICO
 * do manifesto do artefato (01/12/2026, tarefa T6j; o gravador é da T6s).
 *
 * O QUE ESTES TESTES MEDEM:
 *  - o que `gravarManifesto` grava, `lerManifesto` lê igual (os dois são o
 *    mesmo formato: `arquivos: { nome: { sha256, bytes } }`, NÃO a forma
 *    antiga `{ nome: sha256 }` da tabela 1.2 da spec, que é recusada);
 *  - cada defeito de FORMA = MANIFESTO_ILEGIVEL (chave a mais ou a menos,
 *    tipo errado, nome fora da lista branca, escritor com attempt ≠ 1, id no
 *    espaço do livro, escritor repetido, mais de 50 escritores, JSON torto,
 *    arquivo enorme, link, pasta no lugar do arquivo);
 *  - forma boa de OUTRO commit ou OUTRO run = MANIFESTO_NAO_BATE (o artefato
 *    de um run não vale para outro);
 *  - o leitor não é chamado sem dizer o commit e o run esperados.
 */
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import * as fsNode from "node:fs";
import path from "node:path";
import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  ARQUIVO_DO_LIVRO,
  ARQUIVO_DO_MANIFESTO,
  ESCRITORES_MAXIMOS,
  PASTA_DOS_LOGS,
  gravarManifesto,
  lerBytesDoArtefato,
  lerManifesto,
  mesmosEscritores,
} from "../scripts/frota/orquestrador/job/artefato.mjs";
import { ID_BASE_DO_LIVRO } from "../scripts/frota/orquestrador/livro.mjs";

const SHA = "a".repeat(40);
const OUTRO_SHA = "b".repeat(40);
const RUN = 46_300_000_001;
const ESC1 = 46_299_999_001;
const ESC2 = 46_299_999_002;
const ID1 = 2 ** 52 + 3;
const HEX = "c".repeat(64);
const desde = "2026-12-01T10:00:00.000Z";

const sha256 = (b) => createHash("sha256").update(b).digest("hex");

async function comPasta(fn) {
  const pasta = await Deno.makeTempDir({ prefix: "frota-manifesto-" });
  try {
    return await fn(pasta);
  } finally {
    await Deno.remove(pasta, { recursive: true });
  }
}

/** Um manifesto válido de verdade, escrito como o gravador escreve. */
function manifestoBom(over = {}) {
  return {
    versao: 1,
    sha: SHA,
    runId: RUN,
    attempt: 1,
    escritores: [
      { runId: ESC1, attempt: 1, desde },
      { runId: ESC2, attempt: 1, desde },
    ],
    arquivos: {
      "diario.json": { sha256: HEX, bytes: 12 },
      "livro.json": { sha256: HEX, bytes: 0 },
      [`logs/${ID1}.log`]: { sha256: HEX, bytes: 7 },
    },
    ...over,
  };
}

function gravar(pasta, objeto) {
  const caminho = path.join(pasta, ARQUIVO_DO_MANIFESTO);
  fsNode.writeFileSync(
    caminho,
    typeof objeto === "string" ? objeto : JSON.stringify(objeto),
  );
  return caminho;
}

function capturar(fn) {
  try {
    fn();
  } catch (e) {
    return e;
  }
  throw new Error("era para lançar");
}

const ler = (caminho, esperado = { sha: SHA, runId: RUN }) =>
  lerManifesto(caminho, esperado);

// ----------------------------------------------------------- controle

Deno.test("controle: o que o gravador grava, o leitor lê igual (com sha256 e bytes por arquivo)", async () => {
  await comPasta((pasta) => {
    const escrever = (rel, texto) => {
      const alvo = path.join(pasta, ...rel.split("/"));
      fsNode.mkdirSync(path.dirname(alvo), { recursive: true });
      fsNode.writeFileSync(alvo, texto);
    };
    escrever("diario.json", '{"versao":1}\n');
    escrever("livro.json", "livro\n");
    escrever(`logs/${ID1}.log`, "ção\n");
    const gravado = gravarManifesto(pasta, {
      sha: SHA,
      runId: RUN,
      attempt: 1,
      escritores: [{ runId: ESC1, attempt: 1, desde }],
    });
    const lido = ler(path.join(pasta, ARQUIVO_DO_MANIFESTO));
    assertEquals(lido, gravado);
    assertEquals(lido.arquivos["livro.json"], {
      sha256: sha256("livro\n"),
      bytes: 6,
    });
    assertEquals(lido.arquivos[`logs/${ID1}.log`].bytes, 6); // ç e ã têm 2 bytes cada
  });
});

Deno.test("controle: os nomes que o leitor usa são os do livro (importados, não digitados)", () => {
  assertEquals(ARQUIVO_DO_LIVRO, "livro.json");
  assertEquals(PASTA_DOS_LOGS, "logs");
  assertEquals(ESCRITORES_MAXIMOS, 50);
});

Deno.test("controle: manifesto sem escritores e com exatamente 50 escritores serve", async () => {
  await comPasta((pasta) => {
    assertEquals(
      ler(gravar(pasta, manifestoBom({ escritores: [] }))).escritores,
      [],
    );
    const cinquenta = Array.from({ length: ESCRITORES_MAXIMOS }, (_, i) => ({
      runId: ESC1 + i,
      attempt: 1,
      desde,
    }));
    assertEquals(
      ler(gravar(pasta, manifestoBom({ escritores: cinquenta }))).escritores
        .length,
      50,
    );
  });
});

// ----------------------------------------------------------- forma: ILEGÍVEL

const ILEGIVEIS = [
  ["versão 2", { versao: 2 }],
  ["versão ausente", { versao: undefined }],
  ["versão em texto", { versao: "1" }],
  ["sha curto", { sha: "abc" }],
  ["sha em maiúsculas", { sha: "A".repeat(40) }],
  ["sha que não é texto", { sha: 5 }],
  ["runId zero", { runId: 0 }],
  ["runId negativo", { runId: -1 }],
  ["runId em texto", { runId: String(RUN) }],
  ["runId fracionário", { runId: 1.5 }],
  ["runId no espaço do livro", { runId: ID_BASE_DO_LIVRO }],
  ["attempt 2", { attempt: 2 }],
  ["attempt 0", { attempt: 0 }],
  ["attempt em texto", { attempt: "1" }],
  ["attempt ausente", { attempt: undefined }],
  ["escritores que não é lista", { escritores: {} }],
  ["escritores nulo", { escritores: null }],
  ["arquivos ausente", { arquivos: undefined }],
  ["arquivos como lista", { arquivos: [] }],
  ["arquivos nulo", { arquivos: null }],
  ["chave a mais no cabeçalho", { extra: true }],
  [
    "escritor com attempt 2 (anomalia: o job recusa a tentativa 2 na entrada)",
    { escritores: [{ runId: ESC1, attempt: 2, desde }] },
  ],
  [
    "escritor com attempt 0",
    { escritores: [{ runId: ESC1, attempt: 0, desde }] },
  ],
  [
    "escritor com attempt em texto",
    { escritores: [{ runId: ESC1, attempt: "1", desde }] },
  ],
  ["escritor sem desde", { escritores: [{ runId: ESC1, attempt: 1 }] }],
  [
    "escritor com desde vazio",
    { escritores: [{ runId: ESC1, attempt: 1, desde: "" }] },
  ],
  [
    "escritor com chave a mais",
    { escritores: [{ runId: ESC1, attempt: 1, desde, quem: "x" }] },
  ],
  [
    "escritor com runId no espaço do livro (um run virtual não é frota.yml)",
    { escritores: [{ runId: ID_BASE_DO_LIVRO + 1, attempt: 1, desde }] },
  ],
  [
    "escritor com runId em texto",
    { escritores: [{ runId: String(ESC1), attempt: 1, desde }] },
  ],
  ["escritor que não é objeto", { escritores: [ESC1] }],
  [
    "o mesmo escritor duas vezes",
    {
      escritores: [
        { runId: ESC1, attempt: 1, desde },
        { runId: ESC1, attempt: 1, desde },
      ],
    },
  ],
  [
    "51 escritores (acima do teto)",
    {
      escritores: Array.from({ length: ESCRITORES_MAXIMOS + 1 }, (_, i) => ({
        runId: ESC1 + i,
        attempt: 1,
        desde,
      })),
    },
  ],
  [
    "a forma ANTIGA { nome: sha256 } da tabela 1.2 da spec",
    { arquivos: { "diario.json": HEX } },
  ],
  [
    "arquivo com chave a mais",
    { arquivos: { "diario.json": { sha256: HEX, bytes: 1, mtime: 0 } } },
  ],
  ["arquivo sem bytes", { arquivos: { "diario.json": { sha256: HEX } } }],
  [
    "sha256 curto",
    { arquivos: { "diario.json": { sha256: "abc", bytes: 1 } } },
  ],
  [
    "sha256 em maiúsculas",
    { arquivos: { "diario.json": { sha256: "C".repeat(64), bytes: 1 } } },
  ],
  [
    "bytes negativo",
    { arquivos: { "diario.json": { sha256: HEX, bytes: -1 } } },
  ],
  [
    "bytes fracionário",
    { arquivos: { "diario.json": { sha256: HEX, bytes: 1.5 } } },
  ],
  [
    "bytes em texto",
    { arquivos: { "diario.json": { sha256: HEX, bytes: "1" } } },
  ],
  [
    "trava.json listado (nunca entra no artefato)",
    { arquivos: { "trava.json": { sha256: HEX, bytes: 1 } } },
  ],
  [
    "o próprio manifesto listado",
    { arquivos: { "manifesto.json": { sha256: HEX, bytes: 1 } } },
  ],
  [
    "nome com ..",
    { arquivos: { "../diario.json": { sha256: HEX, bytes: 1 } } },
  ],
  [
    "passos/ listado",
    { arquivos: { "passos/1/resumo-do-passo.md": { sha256: HEX, bytes: 1 } } },
  ],
  [
    "log com id com zero à esquerda",
    { arquivos: { "logs/01.log": { sha256: HEX, bytes: 1 } } },
  ],
  [
    "log com barra invertida",
    { arquivos: { "logs\\1.log": { sha256: HEX, bytes: 1 } } },
  ],
  [
    "log fora do padrão (logs/x.txt)",
    { arquivos: { "logs/x.txt": { sha256: HEX, bytes: 1 } } },
  ],
];

for (const [nome, mudanca] of ILEGIVEIS) {
  Deno.test(`ilegível: ${nome}`, async () => {
    await comPasta((pasta) => {
      const m = manifestoBom();
      for (const [k, v] of Object.entries(mudanca)) {
        if (v === undefined) delete m[k];
        else m[k] = v;
      }
      const e = capturar(() => ler(gravar(pasta, m)));
      assertEquals(e.codigo, "MANIFESTO_ILEGIVEL", e.message);
    });
  });
}

for (const [nome, texto] of [
  ["JSON torto", "{nao"],
  ["vazio", ""],
  ["uma lista", "[]"],
  ["nulo", "null"],
  ["um número", "5"],
]) {
  Deno.test(`ilegível: o arquivo é ${nome}`, async () => {
    await comPasta((pasta) => {
      const e = capturar(() => ler(gravar(pasta, texto)));
      assertEquals(e.codigo, "MANIFESTO_ILEGIVEL", e.message);
    });
  });
}

Deno.test("ilegível: arquivo ausente, pasta no lugar do arquivo e arquivo enorme", async () => {
  await comPasta((pasta) => {
    const caminho = path.join(pasta, ARQUIVO_DO_MANIFESTO);
    assertEquals(
      capturar(() => ler(caminho)).codigo,
      "MANIFESTO_ILEGIVEL",
      "ausente",
    );
    fsNode.mkdirSync(caminho);
    assertEquals(
      capturar(() => ler(caminho)).codigo,
      "MANIFESTO_ILEGIVEL",
      "pasta",
    );
    fsNode.rmdirSync(caminho);
    // 9 MiB de espaços e um objeto válido no fim: acima do teto, nem se tenta ler como JSON
    fsNode.writeFileSync(
      caminho,
      `${" ".repeat(9 * 1024 * 1024)}${JSON.stringify(manifestoBom())}`,
    );
    assertEquals(
      capturar(() => ler(caminho)).codigo,
      "MANIFESTO_ILEGIVEL",
      "enorme",
    );
  });
});

Deno.test("ilegível: o manifesto sendo um link (quando o sistema deixa criar) não é seguido", async () => {
  await comPasta(async (pasta) => {
    const fora = await Deno.makeTempDir({ prefix: "frota-manifesto-fora-" });
    try {
      const real = gravar(fora, manifestoBom());
      const link = path.join(pasta, ARQUIVO_DO_MANIFESTO);
      try {
        fsNode.symlinkSync(real, link, "file");
      } catch (e) {
        // Windows sem modo desenvolvedor não cria link de arquivo (EPERM); o CI (Linux) cria
        assert(e.code === "EPERM", String(e.code));
        return;
      }
      assertEquals(capturar(() => ler(link)).codigo, "MANIFESTO_ILEGIVEL");
    } finally {
      await Deno.remove(fora, { recursive: true });
    }
  });
});

// ----------------------------------------------------------- NÃO BATE

Deno.test("não bate: forma boa, mas de OUTRO commit ou de OUTRO run", async () => {
  await comPasta((pasta) => {
    const caminho = gravar(pasta, manifestoBom());
    assertEquals(
      capturar(() => ler(caminho, { sha: OUTRO_SHA, runId: RUN })).codigo,
      "MANIFESTO_NAO_BATE",
    );
    assertEquals(
      capturar(() => ler(caminho, { sha: SHA, runId: RUN + 1 })).codigo,
      "MANIFESTO_NAO_BATE",
    );
  });
});

Deno.test("a forma é conferida ANTES do que ele diz: defeito de forma num manifesto de outro run é ILEGIVEL", async () => {
  await comPasta((pasta) => {
    const caminho = gravar(pasta, manifestoBom({ versao: 2 }));
    assertEquals(
      capturar(() => ler(caminho, { sha: OUTRO_SHA, runId: 1 })).codigo,
      "MANIFESTO_ILEGIVEL",
    );
  });
});

// ----------------------------------------------------------- uso

Deno.test("o leitor exige dizer o commit e o run esperados (sem isso, não lê nada)", async () => {
  await comPasta((pasta) => {
    const caminho = gravar(pasta, manifestoBom());
    for (const esperado of [
      undefined,
      {},
      { sha: SHA },
      { runId: RUN },
      { sha: "curto", runId: RUN },
      { sha: SHA, runId: String(RUN) },
    ]) {
      const e = capturar(() => lerManifesto(caminho, esperado));
      assert(e instanceof TypeError, `${JSON.stringify(esperado)}: ${e}`);
    }
  });
});

Deno.test("ler duas vezes dá o mesmo resultado, e o arquivo não muda", async () => {
  await comPasta((pasta) => {
    const caminho = gravar(pasta, manifestoBom());
    const antes = fsNode.readFileSync(caminho);
    assertEquals(ler(caminho), ler(caminho));
    assertEquals(fsNode.readFileSync(caminho), antes);
  });
});

// ----------------------------------------------------------- os auxiliares que a restauração reusa

const e = (runId, attempt = 1) => ({ runId, attempt, desde });

Deno.test("mesmosEscritores: o mesmo conjunto de { runId, attempt }, em qualquer ordem; sobra, falta, repetição e tentativa diferente = não", () => {
  assertEquals(mesmosEscritores([], []), true);
  assertEquals(mesmosEscritores([e(1), e(2)], [e(2), e(1)]), true);
  assertEquals(mesmosEscritores([e(1), e(2)], [e(1)]), false, "sobra no livro");
  assertEquals(mesmosEscritores([e(1)], [e(1), e(2)]), false, "falta no livro");
  assertEquals(mesmosEscritores([e(1)], [e(1, 2)]), false, "tentativa trocada");
  assertEquals(
    mesmosEscritores([e(1), e(1)], [e(1)]),
    false,
    "repetido no livro",
  );
  assertEquals(
    mesmosEscritores([e(1)], [e(1), e(1)]),
    false,
    "repetido no manifesto",
  );
  assertEquals(mesmosEscritores([e(1), e(1)], [e(1), e(2)]), false);
});

Deno.test("lerBytesDoArtefato: devolve os bytes; tamanho diferente do esperado, pasta e arquivo ausente = erro, sem ler", async () => {
  await comPasta((pasta) => {
    const arq = path.join(pasta, "a.bin");
    fsNode.writeFileSync(arq, Buffer.from([1, 2, 3]));
    assertEquals([...lerBytesDoArtefato(arq, "a.bin")], [1, 2, 3]);
    assertEquals([...lerBytesDoArtefato(arq, "a.bin", 3)], [1, 2, 3]);
    for (const [caminho, esperado] of [
      [arq, 2],
      [arq, 4],
      [pasta, undefined],
      [path.join(pasta, "nao-existe"), undefined],
    ]) {
      const erro = capturar(() => lerBytesDoArtefato(caminho, "x", esperado));
      assertEquals(erro.codigo, "ARTEFATO_RECUSADO");
    }
  });
});
