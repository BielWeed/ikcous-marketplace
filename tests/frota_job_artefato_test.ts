// @ts-nocheck
/* eslint-disable security/detect-non-literal-fs-filename -- teste: os caminhos são pastas temporárias criadas aqui (Deno.makeTempDir). */
/**
 * scripts/frota/orquestrador/job/artefato.mjs — o manifesto do artefato que o
 * job da frota sobe (SPEC-T6-FROTA-NO-JOB-01-12, §1.2, invariante 10,
 * tarefa T6s).
 *
 * O QUE ESTES TESTES MEDEM:
 *  - caminho feliz: diario.json, livro.json e logs/<id>.log entram com o
 *    sha256 e os bytes de cada um (conferidos aqui com node:crypto); o
 *    manifesto vai ao disco igual ao que volta, e não lista a si mesmo;
 *  - arquivo estranho na pasta (na raiz ou em logs/) = ERRO, e nenhum
 *    manifesto é gravado — nunca "ignora e segue";
 *  - trava.json (e as sobras da trava e do diário) nunca entra: ERRO;
 *  - subpasta fora de logs/, pasta dentro de logs/, link simbólico (junção)
 *    em qualquer ponto, a própria pasta sendo link = ERRO;
 *  - nome com "..", absoluto, com barra invertida ou fora do padrão =
 *    recusado por ehNomeDoArtefato (a régua que a restauração reusa);
 *  - o cabeçalho (sha, runId, attempt, escritores) é conferido antes de
 *    qualquer leitura, e chave a mais é erro;
 *  - rodar duas vezes dá o mesmo manifesto.
 *
 * Tudo em pasta temporária de verdade (Deno.makeTempDir), apagada no fim.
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
  ARQUIVO_DA_TRAVA,
  ARQUIVO_DO_DIARIO,
} from "../scripts/frota/orquestrador/diario.mjs";
import {
  ARQUIVO_DO_MANIFESTO,
  VERSAO_DO_MANIFESTO,
  ehNomeDoArtefato,
  gravarManifesto,
} from "../scripts/frota/orquestrador/job/artefato.mjs";

const SHA = "a".repeat(40);
const RUN = 12_345_678_901;
const ID1 = 2 ** 52;
const ID2 = 2 ** 52 + 7;
const CABECALHO = {
  sha: SHA,
  runId: RUN,
  attempt: 1,
  escritores: [
    { runId: 11_111_111_111, attempt: 1, desde: "2026-12-01T10:00:00.000Z" },
  ],
};

async function comPasta(fn) {
  const pasta = await Deno.makeTempDir({ prefix: "frota-artefato-" });
  try {
    return await fn(pasta);
  } finally {
    await Deno.remove(pasta, { recursive: true });
  }
}

function escrever(pasta, rel, conteudo) {
  const alvo = path.join(pasta, ...rel.split("/"));
  fsNode.mkdirSync(path.dirname(alvo), { recursive: true });
  fsNode.writeFileSync(alvo, conteudo);
}

/** A pasta de um job que terminou bem: diário, livro e dois logs. */
function pastaBoa(pasta) {
  escrever(pasta, ARQUIVO_DO_DIARIO, '{"versao":1}\n');
  escrever(pasta, "livro.json", '{"versao":2,"runs":[]}\n');
  escrever(pasta, `logs/${ID1}.log`, "VEREDITO: ok\nção\n");
  escrever(pasta, `logs/${ID2}.log`, "");
}

const sha256 = (b) => createHash("sha256").update(b).digest("hex");

function capturar(fn) {
  try {
    fn();
  } catch (e) {
    return e;
  }
  throw new Error("era para lançar");
}

const semManifesto = (pasta) =>
  assert(
    !fsNode.existsSync(path.join(pasta, ARQUIVO_DO_MANIFESTO)),
    "o manifesto não podia ter sido gravado",
  );

/** Recusa com o código certo, citando `trecho`, e sem manifesto no disco. */
function recusa(pasta, trecho, cabecalho = CABECALHO) {
  const e = capturar(() => gravarManifesto(pasta, cabecalho));
  assertEquals(e.codigo, "ARTEFATO_RECUSADO", e.message);
  if (trecho) assert(e.message.includes(trecho), e.message);
  semManifesto(pasta);
  return e;
}

// ------------------------------------------------------------ caminho feliz

Deno.test("caminho feliz: diário, livro e logs com sha256 e bytes; o manifesto no disco é o que volta e não lista a si mesmo", async () => {
  await comPasta((pasta) => {
    pastaBoa(pasta);
    const m = gravarManifesto(pasta, CABECALHO);
    const ler = (rel) =>
      fsNode.readFileSync(path.join(pasta, ...rel.split("/")));
    const nomes = [
      ARQUIVO_DO_DIARIO,
      "livro.json",
      `logs/${ID1}.log`,
      `logs/${ID2}.log`,
    ].sort();
    assertEquals(Object.keys(m.arquivos), nomes);
    const porNome = new Map(Object.entries(m.arquivos));
    for (const nome of nomes) {
      const b = ler(nome);
      assertEquals(porNome.get(nome), { sha256: sha256(b), bytes: b.length });
    }
    // bytes, não caracteres: "ção" tem 3 caracteres e 5 bytes
    assertEquals(
      m.arquivos[`logs/${ID1}.log`].bytes,
      Buffer.byteLength("VEREDITO: ok\nção\n", "utf8"),
    );
    assertEquals(m.arquivos[`logs/${ID2}.log`].bytes, 0);
    assertEquals(m.versao, VERSAO_DO_MANIFESTO);
    assertEquals(m.sha, SHA);
    assertEquals(m.runId, RUN);
    assertEquals(m.attempt, 1);
    assertEquals(m.escritores, CABECALHO.escritores);
    const noDisco = JSON.parse(ler(ARQUIVO_DO_MANIFESTO).toString("utf8"));
    assertEquals(noDisco, m);
    assert(!(ARQUIVO_DO_MANIFESTO in m.arquivos));
    // nenhuma sobra do temporário
    assertEquals(
      fsNode.readdirSync(pasta).sort(),
      [ARQUIVO_DO_DIARIO, "livro.json", "logs", ARQUIVO_DO_MANIFESTO].sort(),
    );
  });
});

Deno.test("rodar duas vezes dá o mesmo manifesto (o anterior é sobrescrito, nunca listado)", async () => {
  await comPasta((pasta) => {
    pastaBoa(pasta);
    const a = gravarManifesto(pasta, CABECALHO);
    const b = gravarManifesto(pasta, CABECALHO);
    assertEquals(b, a);
    // o arquivo mudou entre as duas: o segundo manifesto tem o hash novo
    escrever(pasta, "livro.json", '{"versao":2,"runs":[1]}\n');
    const c = gravarManifesto(pasta, CABECALHO);
    assert(c.arquivos["livro.json"].sha256 !== a.arquivos["livro.json"].sha256);
  });
});

Deno.test("pasta vazia e logs/ vazia = manifesto sem arquivos (válido)", async () => {
  await comPasta((pasta) => {
    assertEquals(gravarManifesto(pasta, CABECALHO).arquivos, {});
    fsNode.mkdirSync(path.join(pasta, "logs"));
    assertEquals(gravarManifesto(pasta, CABECALHO).arquivos, {});
  });
});

Deno.test("os escritores entram só com runId, attempt e desde (nada a mais viaja no manifesto)", async () => {
  await comPasta((pasta) => {
    pastaBoa(pasta);
    const e = capturar(() =>
      gravarManifesto(pasta, {
        ...CABECALHO,
        escritores: [{ ...CABECALHO.escritores[0], extra: "x" }],
      }),
    );
    assertEquals(e.codigo, "ARTEFATO_RECUSADO");
    semManifesto(pasta);
  });
});

// ------------------------------------------------ só a lista branca entra

// "Diario.json" fica só no teste de ehNomeDoArtefato: no Windows o disco não
// distingue maiúscula, e escrevê-lo sobrescreve o diario.json.
Deno.test("arquivo estranho na raiz = erro, nenhum manifesto (nunca ignorado em silêncio)", async () => {
  for (const estranho of [
    "resumo.md",
    "resumo.json",
    "loja-abc.md",
    "livro.json.bak",
    ".oculto",
  ]) {
    await comPasta((pasta) => {
      pastaBoa(pasta);
      escrever(pasta, estranho, "x");
      recusa(pasta, estranho);
    });
  }
});

Deno.test("trava.json nunca entra: presente na pasta = erro; as sobras da trava e do diário também", async () => {
  for (const sobra of [
    ARQUIVO_DA_TRAVA,
    `${ARQUIVO_DA_TRAVA}.retomada`,
    `${ARQUIVO_DO_DIARIO}.tmp-123-1`,
    `${ARQUIVO_DO_MANIFESTO}.tmp-9`,
  ]) {
    await comPasta((pasta) => {
      pastaBoa(pasta);
      escrever(pasta, sobra, '{"pid":1}');
      recusa(pasta, sobra);
    });
  }
  // a mensagem da trava diz o que fazer
  await comPasta((pasta) => {
    pastaBoa(pasta);
    escrever(pasta, ARQUIVO_DA_TRAVA, '{"pid":1}');
    const e = recusa(pasta, ARQUIVO_DA_TRAVA);
    assert(e.message.includes("nunca"), e.message);
  });
});

Deno.test("subpasta fora de logs/ = erro (passos/, uma pasta vazia qualquer)", async () => {
  await comPasta((pasta) => {
    pastaBoa(pasta);
    escrever(pasta, "passos/1/resumo-do-passo.md", "x");
    recusa(pasta, "passos");
  });
  await comPasta((pasta) => {
    pastaBoa(pasta);
    fsNode.mkdirSync(path.join(pasta, "vazia"));
    recusa(pasta, "vazia");
  });
});

Deno.test("dentro de logs/: subpasta, nome fora do padrão <id>.log = erro", async () => {
  for (const rel of [
    "logs/sub/1.log",
    "logs/x.log",
    "logs/0.log",
    "logs/01.log",
    "logs/1.txt",
    "logs/1.log.tmp",
    "logs/9007199254740993.log",
    "logs/-1.log",
  ]) {
    await comPasta((pasta) => {
      pastaBoa(pasta);
      escrever(pasta, rel, "x");
      recusa(pasta, rel.split("/")[1]);
    });
  }
});

Deno.test("tipo errado: logs como arquivo, diario.json como pasta, manifesto.json como pasta = erro", async () => {
  await comPasta((pasta) => {
    escrever(pasta, ARQUIVO_DO_DIARIO, "{}");
    escrever(pasta, "logs", "eu sou um arquivo");
    recusa(pasta, "logs");
  });
  await comPasta((pasta) => {
    fsNode.mkdirSync(path.join(pasta, ARQUIVO_DO_DIARIO));
    recusa(pasta, ARQUIVO_DO_DIARIO);
  });
  await comPasta((pasta) => {
    pastaBoa(pasta);
    fsNode.mkdirSync(path.join(pasta, ARQUIVO_DO_MANIFESTO));
    const e = capturar(() => gravarManifesto(pasta, CABECALHO));
    assertEquals(e.codigo, "ARTEFATO_RECUSADO");
    assert(e.message.includes(ARQUIVO_DO_MANIFESTO), e.message);
  });
});

// ----------------------------------------------------- links simbólicos

Deno.test("logs/ sendo junção para fora da pasta = erro (não seguimos)", async () => {
  await comPasta(async (pasta) => {
    const fora = await Deno.makeTempDir({ prefix: "frota-artefato-fora-" });
    try {
      escrever(fora, `${ID1}.log`, "de fora");
      escrever(pasta, ARQUIVO_DO_DIARIO, "{}");
      fsNode.symlinkSync(fora, path.join(pasta, "logs"), "junction");
      const e = recusa(pasta, "logs");
      assert(e.message.includes("link"), e.message);
    } finally {
      await Deno.remove(path.join(pasta, "logs")).catch(() => {});
      await Deno.remove(fora, { recursive: true });
    }
  });
});

Deno.test("junção dentro de logs/ = erro", async () => {
  await comPasta(async (pasta) => {
    const fora = await Deno.makeTempDir({ prefix: "frota-artefato-fora-" });
    try {
      pastaBoa(pasta);
      fsNode.symlinkSync(
        fora,
        path.join(pasta, "logs", `${ID2 + 1}.log`),
        "junction",
      );
      recusa(pasta, `${ID2 + 1}.log`);
    } finally {
      await Deno.remove(path.join(pasta, "logs", `${ID2 + 1}.log`)).catch(
        () => {},
      );
      await Deno.remove(fora, { recursive: true });
    }
  });
});

Deno.test("link simbólico de arquivo com nome da lista branca = erro (quando o sistema deixa criar)", async () => {
  await comPasta(async (pasta) => {
    const fora = await Deno.makeTempDir({ prefix: "frota-artefato-fora-" });
    try {
      escrever(fora, "alvo.json", "{}");
      try {
        fsNode.symlinkSync(
          path.join(fora, "alvo.json"),
          path.join(pasta, "livro.json"),
          "file",
        );
      } catch (e) {
        // Windows sem modo desenvolvedor não cria link de arquivo (EPERM); o
        // CI (Linux) cria. As junções dos testes anteriores cobrem o Windows.
        assert(e.code === "EPERM", String(e.code));
        return;
      }
      recusa(pasta, "livro.json");
    } finally {
      await Deno.remove(fora, { recursive: true });
    }
  });
});

Deno.test("a própria pasta sendo link, inexistente ou um arquivo = erro", async () => {
  await comPasta(async (pasta) => {
    escrever(pasta, "real/diario.json", "{}");
    const link = path.join(pasta, "link-raiz");
    fsNode.symlinkSync(path.join(pasta, "real"), link, "junction");
    try {
      const e = capturar(() => gravarManifesto(link, CABECALHO));
      assertEquals(e.codigo, "ARTEFATO_RECUSADO");
    } finally {
      await Deno.remove(link);
    }
    assertEquals(
      capturar(() => gravarManifesto(path.join(pasta, "nao-existe"), CABECALHO))
        .codigo,
      "ARTEFATO_RECUSADO",
    );
    assertEquals(
      capturar(() =>
        gravarManifesto(path.join(pasta, "real", ARQUIVO_DO_DIARIO), CABECALHO),
      ).codigo,
      "ARTEFATO_RECUSADO",
    );
  });
});

// ------------------------------------------------------------ o cabeçalho

Deno.test("cabeçalho errado = erro antes de qualquer leitura, nenhum manifesto", async () => {
  const ruins = [
    undefined,
    null,
    { ...CABECALHO, sha: "abc" },
    { ...CABECALHO, sha: "A".repeat(40) },
    { ...CABECALHO, runId: 0 },
    { ...CABECALHO, runId: "12345" },
    { ...CABECALHO, runId: 1.5 },
    { ...CABECALHO, attempt: 2 },
    { ...CABECALHO, attempt: "1" },
    { ...CABECALHO, escritores: undefined },
    { ...CABECALHO, escritores: "x" },
    { ...CABECALHO, escritores: [null] },
    { ...CABECALHO, escritores: [{ runId: 0, attempt: 1, desde: "x" }] },
    { ...CABECALHO, escritores: [{ runId: 1, attempt: 0, desde: "x" }] },
    { ...CABECALHO, escritores: [{ runId: 1, attempt: 1, desde: "" }] },
    { ...CABECALHO, escritores: [{ runId: 1, attempt: 1 }] },
    { ...CABECALHO, versao: 7 },
    { ...CABECALHO, arquivos: {} },
  ];
  for (const cab of ruins) {
    await comPasta((pasta) => {
      pastaBoa(pasta);
      const e = capturar(() => gravarManifesto(pasta, cab));
      assertEquals(e.codigo, "ARTEFATO_RECUSADO", JSON.stringify(cab));
      semManifesto(pasta);
    });
  }
});

// ------------------------------------------------------ a régua do nome

Deno.test("ehNomeDoArtefato: só diario.json, livro.json e logs/<id>.log; '..', absoluto, barra invertida e o resto = não", () => {
  for (const ok of [
    ARQUIVO_DO_DIARIO,
    "livro.json",
    "logs/1.log",
    `logs/${ID1}.log`,
    `logs/${Number.MAX_SAFE_INTEGER}.log`,
  ])
    assert(ehNomeDoArtefato(ok), ok);
  for (const nao of [
    ARQUIVO_DA_TRAVA,
    ARQUIVO_DO_MANIFESTO,
    "../diario.json",
    "./diario.json",
    "/diario.json",
    "C:/diario.json",
    "C:\\diario.json",
    "\\\\servidor\\diario.json",
    "logs/../diario.json",
    "logs/../../x.log",
    "logs\\1.log",
    "logs//1.log",
    "logs/1.log/",
    "logs/",
    "logs",
    "logs/sub/1.log",
    "logs/0.log",
    "logs/01.log",
    "logs/9007199254740993.log",
    "Diario.json",
    "diario.json ",
    "",
    null,
    undefined,
    42,
  ])
    assert(!ehNomeDoArtefato(nao), JSON.stringify(nao));
});
