import { Buffer } from "node:buffer";
// @ts-nocheck
/* eslint-disable security/detect-non-literal-fs-filename -- teste: os caminhos são pastas temporárias criadas aqui (Deno.makeTempDir). */
/**
 * scripts/frota/orquestrador/job/varredura.mjs — a varredura de segredo que
 * roda ANTES de o artefato do job da frota subir (SPEC-T6-FROTA-NO-JOB-01-12,
 * invariante 13, tarefa T6t).
 *
 * O QUE ESTES TESTES MEDEM:
 *  - o valor exato de um segredo num logs/ aninhado = achado com arquivo
 *    relativo e posição em BYTES (prefixo com acento prova que não é char);
 *  - a forma JSON-escapada, a base64 nos 3 alinhamentos e a base64url;
 *  - os padrões de exigirSemSegredo (reusados, não copiados) e `ghs_`, mesmo
 *    colado em texto (sem fronteira de palavra antes);
 *  - a fronteira de bloco: o valor partido entre dois blocos é achado UMA vez,
 *    em toda posição de corte possível;
 *  - segredo vazio, ausente, curto ou nome estranho = VARREDURA_IMPOSSIVEL;
 *    pasta inexistente também; o ambiente NÃO é lido;
 *  - link simbólico (arquivo ou pasta) = recusa, sem seguir;
 *  - pasta limpa = zero achados;
 *  - o retorno e as mensagens de erro nunca trazem o segredo nem pedaço dele,
 *    nem quando o segredo está no NOME do arquivo.
 *
 * Tudo em pasta temporária de verdade (Deno.makeTempDir), apagada no fim.
 * Os "segredos" são inventados aqui; nenhum token real.
 */
import * as fsNode from "node:fs";
import path from "node:path";
import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { VALORES_DE_SEGREDO } from "../scripts/frota/orquestrador/diario.mjs";
import {
  PADROES_DA_VARREDURA,
  TAMANHO_MINIMO_DO_SEGREDO,
  varrerPasta,
} from "../scripts/frota/orquestrador/job/varredura.mjs";

// Inventados. Só letras Q, W, X, Z e dígitos 7/8/9 no primeiro: nenhuma
// delas aparece em nome de arquivo, tipo de achado ou mensagem (minúsculas
// e outros nomes) — dá para provar que NENHUM caractere vazou.
const SUPA = "QWXZQWXZQWXZQWXZQWXZQWXZ";
const GH = "ghx_FakeToken0123456789abcdefABCDEF";
const SEGREDOS = { SUPABASE_ACCESS_TOKEN_LOJAS: SUPA, GH_TOKEN: GH };

async function comPasta(fn) {
  const pasta = await Deno.makeTempDir({ prefix: "frota-varredura-" });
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

/** Nenhum pedaço de 4+ caracteres do segredo dentro de `texto`. */
function semPedaco(texto, segredo) {
  for (let i = 0; i + 4 <= segredo.length; i++) {
    const pedaco = segredo.slice(i, i + 4);
    assert(
      !texto.includes(pedaco),
      `pedaço do segredo vazou: posição ${i} do segredo`,
    );
  }
}

function capturar(fn) {
  try {
    fn();
  } catch (e) {
    return e;
  }
  throw new Error("era para lançar");
}

const tiposDe = (r) => r.achados.map((a) => a.tipo);

/** Bytes pseudo-aleatórios de semente fixa (mulberry32): o caso é reprodutível. */
function bytesDaSemente(semente, n) {
  let t = semente >>> 0;
  const saida = [];
  for (let i = 0; i < n; i++) {
    t = (t + 0x6d2b79f5) >>> 0;
    let x = Math.imul(t ^ (t >>> 15), 1 | t);
    x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
    saida.push(((x ^ (x >>> 14)) >>> 0) & 0xff);
  }
  return Buffer.from(saida);
}

Deno.test("valor exato num logs/ aninhado: arquivo relativo e posição em bytes", async () => {
  await comPasta((pasta) => {
    const prefixo = "ação ✓ começo\n"; // multibyte: byte ≠ caractere
    escrever(pasta, "logs/a/b/x.log", `${prefixo}${SUPA}\nfim`);
    escrever(pasta, "diario.json", "{}");
    const r = varrerPasta(pasta, SEGREDOS);
    assertEquals(r.achados, [
      {
        arquivo: "logs/a/b/x.log",
        posicao: Buffer.byteLength(prefixo),
        tipo: "SUPABASE_ACCESS_TOKEN_LOJAS:exato",
      },
    ]);
    assertEquals(r.arquivos, 2);
  });
});

Deno.test("forma JSON-escapada (aspas e barra invertida) é achada", async () => {
  await comPasta((pasta) => {
    const comAspas = 'Abc"def\\ghi/jklmnopqrs';
    const segredos = { ...SEGREDOS, GH_TOKEN: comAspas };
    const json = JSON.stringify({ log: comAspas });
    escrever(pasta, "livro.json", json);
    const r = varrerPasta(pasta, segredos);
    assert(!json.includes(comAspas), "o valor cru não pode estar no arquivo");
    assertEquals(tiposDe(r), ["GH_TOKEN:json"]);
    assertEquals(r.achados[0].posicao, json.indexOf("Abc"));
    // duplo escape (JSON dentro de string JSON) e a barra escapada também
    escrever(pasta, "livro.json", JSON.stringify({ x: json }));
    assertEquals(tiposDe(varrerPasta(pasta, segredos)), [
      "GH_TOKEN:json-duplo",
    ]);
    escrever(
      pasta,
      "livro.json",
      comAspas
        .replaceAll('"', '\\"')
        .replaceAll("\\g", "\\\\g")
        .replaceAll("/", "\\/"),
    );
    assertEquals(tiposDe(varrerPasta(pasta, segredos)), [
      "GH_TOKEN:json-barra",
    ]);
  });
});

for (const alinhamento of [0, 1, 2]) {
  Deno.test(`base64 no alinhamento ${alinhamento} (valor no meio de um blob)`, async () => {
    await comPasta((pasta) => {
      const antes = Buffer.from("P".repeat(alinhamento + 6)); // 6 = 2 grupos
      const blob = Buffer.concat([
        antes,
        Buffer.from(GH),
        Buffer.from("rabo!"),
      ]);
      const b64 = blob.toString("base64");
      assert(!b64.includes(GH));
      escrever(pasta, "logs/blob.txt", `dados=${b64}\n`);
      const r = varrerPasta(pasta, SEGREDOS);
      assertEquals(tiposDe(r), [`GH_TOKEN:base64-${(alinhamento + 6) % 3}`]);
      // base64url do mesmo blob
      const url = blob.toString("base64url");
      escrever(pasta, "logs/blob.txt", `dados=${url}\n`);
      const tipos = tiposDe(varrerPasta(pasta, SEGREDOS));
      assertEquals(tipos.length, 1);
      assert(
        tipos[0] === `GH_TOKEN:base64url-${(alinhamento + 6) % 3}` ||
          tipos[0] === `GH_TOKEN:base64-${(alinhamento + 6) % 3}`,
        tipos[0],
      );
    });
  });
}

// O vizinho "P" (0x50) tem os bits baixos zerados, e o zero é justamente o
// que o codificador põe no lugar do vizinho desconhecido: um corte de borda
// errado (incluir o caractere que mistura bits do vizinho) passaria. 0xFF e
// bytes de semente fixa ligam esses bits e expõem a borda.
Deno.test("base64: vizinho com bits baixos ligados (0xFF e semente fixa), 3 alinhamentos, base64 e base64url", async () => {
  await comPasta((pasta) => {
    let semente = 20261201;
    const casos = [];
    for (let antes = 0; antes <= 8; antes++) {
      casos.push([Buffer.alloc(antes, 0xff), Buffer.alloc(antes % 4, 0xff)]);
      casos.push([
        bytesDaSemente(semente++, antes),
        bytesDaSemente(semente++, (antes * 5) % 7),
      ]);
    }
    for (let i = 0; i < 30; i++) {
      const tamanhos = bytesDaSemente(semente++, 2);
      casos.push([
        bytesDaSemente(semente++, tamanhos[0] % 61),
        bytesDaSemente(semente++, tamanhos[1] % 8),
      ]);
    }
    const perdidos = [];
    for (const [nome, valor] of Object.entries(SEGREDOS))
      for (const [antes, depois] of casos)
        for (const codificacao of ["base64", "base64url"]) {
          const blob = Buffer.concat([antes, Buffer.from(valor), depois]);
          escrever(
            pasta,
            "logs/blob.txt",
            `dados=${blob.toString(codificacao)}
`,
          );
          const a = antes.length % 3;
          const tipos = tiposDe(varrerPasta(pasta, SEGREDOS));
          if (
            !tipos.includes(`${nome}:base64-${a}`) &&
            !tipos.includes(`${nome}:base64url-${a}`)
          )
            perdidos.push(
              `${nome} ${codificacao} antes=${antes.length} depois=${depois.length}`,
            );
        }
    assertEquals(perdidos, []);
  });
});

Deno.test("ghs_ é achado, inclusive colado em texto (sem fronteira de palavra)", async () => {
  await comPasta((pasta) => {
    const ghs = `ghs_${"a1B2c3D4e5".repeat(4)}`;
    escrever(pasta, "logs/run.log", `token:${ghs}\n`);
    const r = varrerPasta(pasta, SEGREDOS);
    assert(tiposDe(r).includes("padrao:ghs_"), JSON.stringify(tiposDe(r)));
    escrever(pasta, "logs/run.log", `xyz${ghs}\n`); // \bgh[pousr]_ não pega
    const colado = varrerPasta(pasta, SEGREDOS);
    assertEquals(colado.achados, [
      { arquivo: "logs/run.log", posicao: 3, tipo: "padrao:ghs_" },
    ]);
  });
});

Deno.test("os padrões de exigirSemSegredo são os MESMOS objetos (reuso) e acham", async () => {
  for (const re of VALORES_DE_SEGREDO) {
    assert(
      PADROES_DA_VARREDURA.some((p) => p.re.source === re.source),
      `padrão de exigirSemSegredo ausente: ${re.source}`,
    );
  }
  await comPasta((pasta) => {
    const sbp = `sbp_${"0123456789abcdef".repeat(2)}`;
    escrever(pasta, "resumo.md", `chave ${sbp}\n`);
    const r = varrerPasta(pasta, SEGREDOS);
    assertEquals(r.achados.length, 1);
    assertEquals(r.achados[0].posicao, 6);
    assert(r.achados[0].tipo.startsWith("padrao:valor-"), r.achados[0].tipo);
  });
});

Deno.test("fronteira de bloco: valor partido entre blocos é achado uma vez, em todo corte", async () => {
  await comPasta((pasta) => {
    const bloco = 16; // menor que o segredo: ele cruza 1 ou 2 fronteiras
    for (let corte = 1; corte < SUPA.length; corte++) {
      const inicio = bloco * 3 - corte;
      const conteudo = Buffer.concat([
        Buffer.alloc(inicio, 0x2e),
        Buffer.from(SUPA),
        Buffer.alloc(40, 0x2e),
      ]);
      escrever(pasta, "logs/grande.bin", conteudo);
      const r = varrerPasta(pasta, SEGREDOS, { tamanhoDoBloco: bloco });
      assertEquals(
        r.achados,
        [
          {
            arquivo: "logs/grande.bin",
            posicao: inicio,
            tipo: "SUPABASE_ACCESS_TOKEN_LOJAS:exato",
          },
        ],
        `corte ${corte}`,
      );
    }
  });
});

Deno.test("fronteira de bloco: padrão (ghs_) partido entre blocos também", async () => {
  await comPasta((pasta) => {
    const ghs = `ghs_${"a1B2c3D4e5".repeat(4)}`;
    for (const corte of [1, 2, 4, 5, 23]) {
      const inicio = 64 - corte;
      escrever(
        pasta,
        "x.bin",
        Buffer.concat([
          Buffer.alloc(inicio, 0x20),
          Buffer.from(ghs),
          Buffer.alloc(8, 0x20),
        ]),
      );
      const r = varrerPasta(pasta, SEGREDOS, { tamanhoDoBloco: 64 });
      assert(
        r.achados.some((a) => a.posicao === inicio && a.tipo === "padrao:ghs_"),
        `corte ${corte}: ${JSON.stringify(r.achados)}`,
      );
      assertEquals(
        new Set(r.achados.map((a) => `${a.posicao}:${a.tipo}`)).size,
        r.achados.length,
      );
    }
  });
});

// A sobreposição é (maior agulha − 1). O teste de cima usa a agulha exata
// (24); aqui vai a MAIOR (a base64 do segredo mais longo), em todo
// deslocamento do bloco, nos dois regimes: agulha menor que a janela dos
// padrões (64) e agulha maior que ela (aí a conta exata é quem decide).
Deno.test("fronteira de bloco: a MAIOR agulha (base64) partida em todo deslocamento do bloco", async () => {
  await comPasta((pasta) => {
    const longo = `ghx_${"Lm9Np8Oq7Rs6Tu5Vw4".repeat(4)}`; // 76 → base64-0 de 101
    for (const gh of [GH, longo]) {
      const segredos = { ...SEGREDOS, GH_TOKEN: gh };
      const b64 = Buffer.from(gh).toString("base64");
      const maior = Math.floor((8 * gh.length) / 6); // a base64-0 é a maior agulha
      if (gh === longo)
        assert(maior > 65, "o regime 2 precisa de agulha > janela");
      for (const bloco of [16, 7]) {
        const perdidos = [];
        for (let antes = 0; antes < maior + 3 * bloco; antes++) {
          escrever(pasta, "logs/grande.bin", `${".".repeat(antes)}${b64}....`);
          const r = varrerPasta(pasta, segredos, { tamanhoDoBloco: bloco });
          const doBase64 = r.achados.filter(
            (x) => x.tipo === "GH_TOKEN:base64-0",
          );
          if (doBase64.length !== 1 || doBase64[0].posicao !== antes)
            perdidos.push(antes);
        }
        assertEquals(perdidos, [], `segredo de ${gh.length}, bloco ${bloco}`);
      }
    }
  });
});

Deno.test("segredo vazio, ausente, curto ou nome estranho = VARREDURA_IMPOSSIVEL, sem ecoar", async () => {
  await comPasta((pasta) => {
    escrever(pasta, "a.txt", "limpo");
    const curto = "QWXZQWXZQWXZQWX"; // 15
    assertEquals(TAMANHO_MINIMO_DO_SEGREDO, 16);
    const casos = [
      { ...SEGREDOS, GH_TOKEN: "" },
      { ...SEGREDOS, GH_TOKEN: undefined },
      { SUPABASE_ACCESS_TOKEN_LOJAS: SUPA },
      { GH_TOKEN: GH },
      { ...SEGREDOS, SUPABASE_ACCESS_TOKEN_LOJAS: curto },
      { ...SEGREDOS, GH_TOKEN: 1234567890123456 },
      { ...SEGREDOS, "nome estranho": SUPA },
      null,
      undefined,
      "texto",
    ];
    for (const s of casos) {
      const e = capturar(() => varrerPasta(pasta, s));
      assertEquals(e.codigo, "VARREDURA_IMPOSSIVEL", String(e.message));
      for (const ch of "QWXZ") assert(!e.message.includes(ch), e.message);
      semPedaco(e.message, GH);
    }
  });
});

Deno.test("a função não lê o ambiente: segredo só no env continua impossível", async () => {
  await comPasta((pasta) => {
    Deno.env.set("GH_TOKEN", GH);
    try {
      const e = capturar(() =>
        varrerPasta(pasta, { SUPABASE_ACCESS_TOKEN_LOJAS: SUPA }),
      );
      assertEquals(e.codigo, "VARREDURA_IMPOSSIVEL");
    } finally {
      Deno.env.delete("GH_TOKEN");
    }
  });
});

Deno.test("pasta inexistente ou que é arquivo = VARREDURA_IMPOSSIVEL (nunca 'limpa')", async () => {
  await comPasta((pasta) => {
    const e = capturar(() =>
      varrerPasta(path.join(pasta, "nao-existe"), SEGREDOS),
    );
    assertEquals(e.codigo, "VARREDURA_IMPOSSIVEL");
    escrever(pasta, "arq.txt", "x");
    const e2 = capturar(() =>
      varrerPasta(path.join(pasta, "arq.txt"), SEGREDOS),
    );
    assertEquals(e2.codigo, "VARREDURA_IMPOSSIVEL");
  });
});

Deno.test("link simbólico para pasta (junção no Windows) = recusa, sem seguir", async () => {
  await comPasta(async (pasta) => {
    const fora = await Deno.makeTempDir({ prefix: "frota-varredura-fora-" });
    try {
      escrever(fora, "segredo.txt", SUPA);
      escrever(pasta, "logs/ok.log", "limpo");
      fsNode.symlinkSync(fora, path.join(pasta, "logs", "link"), "junction");
      const e = capturar(() => varrerPasta(pasta, SEGREDOS));
      assertEquals(e.codigo, "VARREDURA_IMPOSSIVEL");
      assert(e.message.includes("link simbólico"), e.message);
      assert(e.message.includes("logs/link"), e.message);
      for (const ch of "QWXZ") assert(!e.message.includes(ch), e.message);
    } finally {
      await Deno.remove(path.join(pasta, "logs", "link")).catch(() => {});
      await Deno.remove(fora, { recursive: true });
    }
  });
});

Deno.test("link simbólico para arquivo = recusa (quando o sistema deixa criar)", async () => {
  await comPasta((pasta) => {
    escrever(pasta, "alvo.txt", "limpo");
    try {
      fsNode.symlinkSync(
        path.join(pasta, "alvo.txt"),
        path.join(pasta, "link.txt"),
        "file",
      );
    } catch (e) {
      // Windows sem modo desenvolvedor não cria link de arquivo (EPERM); o
      // CI (Linux) cria. A junção do teste anterior cobre o Windows.
      assert(e.code === "EPERM", String(e.code));
      return;
    }
    const e = capturar(() => varrerPasta(pasta, SEGREDOS));
    assertEquals(e.codigo, "VARREDURA_IMPOSSIVEL");
  });
});

Deno.test("a própria pasta sendo link = recusa", async () => {
  await comPasta(async (pasta) => {
    escrever(pasta, "real/a.txt", "limpo");
    const link = path.join(pasta, "link-raiz");
    fsNode.symlinkSync(path.join(pasta, "real"), link, "junction");
    try {
      const e = capturar(() => varrerPasta(link, SEGREDOS));
      assertEquals(e.codigo, "VARREDURA_IMPOSSIVEL");
    } finally {
      await Deno.remove(link);
    }
  });
});

// Arquivo ou pasta que não se lê tem de FALHAR FECHADO: "não consegui ler"
// nunca pode virar "limpo". No Windows o chmod não tira a leitura (só o bit
// de somente-leitura), então lá o teste é pulado; no CI (Linux, usuário
// runner, não root) ele roda.
Deno.test({
  name: "arquivo e pasta ilegíveis (chmod 000) = VARREDURA_IMPOSSIVEL, nunca limpa [pulado no Windows: lá o chmod não tira a leitura]",
  ignore: Deno.build.os === "windows",
  fn: async () => {
    await comPasta((pasta) => {
      escrever(pasta, "logs/ok.log", "limpo");
      escrever(pasta, "logs/fechado.log", "limpo");
      const arquivo = path.join(pasta, "logs", "fechado.log");
      Deno.chmodSync(arquivo, 0o000);
      try {
        // precondição: se ainda dá para ler (root), o teste não provaria nada
        const negado = capturar(() => fsNode.readFileSync(arquivo));
        assert(negado.code === "EACCES", `precondição: ${negado.code}`);
        const e = capturar(() => varrerPasta(pasta, SEGREDOS));
        assertEquals(e.codigo, "VARREDURA_IMPOSSIVEL");
        assert(e.message.includes("logs/fechado.log"), e.message);
      } finally {
        Deno.chmodSync(arquivo, 0o644);
      }
      escrever(pasta, "trancada/x.txt", "limpo");
      const trancada = path.join(pasta, "trancada");
      Deno.chmodSync(trancada, 0o000);
      try {
        const negado = capturar(() => fsNode.readdirSync(trancada));
        assert(negado.code === "EACCES", `precondição: ${negado.code}`);
        const e = capturar(() => varrerPasta(pasta, SEGREDOS));
        assertEquals(e.codigo, "VARREDURA_IMPOSSIVEL");
        assert(e.message.includes("trancada"), e.message);
      } finally {
        Deno.chmodSync(trancada, 0o755);
      }
    });
  },
});

Deno.test("pasta limpa = zero achados; pasta vazia também", async () => {
  await comPasta((pasta) => {
    assertEquals(varrerPasta(pasta, SEGREDOS), { achados: [], arquivos: 0 });
    escrever(pasta, "diario.json", JSON.stringify({ versao: 1, lojas: {} }));
    escrever(pasta, "logs/1.log", 'FROTA {"evento":"inicio"}\n'.repeat(500));
    escrever(pasta, "vazio.txt", "");
    assertEquals(varrerPasta(pasta, SEGREDOS, { tamanhoDoBloco: 7 }), {
      achados: [],
      arquivos: 3,
    });
  });
});

Deno.test("o retorno nunca contém o segredo: nem no conteúdo, nem no NOME do arquivo", async () => {
  await comPasta((pasta) => {
    const blob = Buffer.concat([
      Buffer.from("PP"),
      Buffer.from(SUPA),
      Buffer.from("z"),
    ]);
    escrever(
      pasta,
      "logs/a.log",
      `${SUPA} ${GH} ${JSON.stringify(GH)} ${blob.toString("base64")}`,
    );
    escrever(pasta, `logs/${SUPA}.log`, "conteudo limpo");
    escrever(pasta, `${GH}/dentro.txt`, GH);
    const r = varrerPasta(pasta, SEGREDOS);
    const texto = JSON.stringify(r);
    for (const ch of "QWXZ")
      assert(!texto.includes(ch), `caractere ${ch} vazou`);
    semPedaco(texto, GH);
    semPedaco(texto, SUPA);
    assert(
      r.achados.some(
        (a) => a.tipo === "nome:SUPABASE_ACCESS_TOKEN_LOJAS:exato",
      ),
    );
    assert(r.achados.some((a) => a.tipo === "nome:GH_TOKEN:exato"));
    assert(
      r.achados.some((a) => a.tipo === "SUPABASE_ACCESS_TOKEN_LOJAS:base64-2"),
    );
    assert(r.achados.length >= 5, texto);
  });
});
