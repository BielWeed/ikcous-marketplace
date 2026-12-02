"use strict";
/* eslint-disable security/detect-object-injection, security/detect-non-literal-fs-filename --
 * As chaves indexadas são os nomes das CENAS e dos MUTANTES, constantes deste arquivo (nunca entrada de fora); o único arquivo
 * escrito é o lote temporário, em os.tmpdir() com o pid deste processo, apagado em seguida. */
/**
 * PROVA VIVA do SQL que `scripts/frota/cadastro-da-loja.mjs` IMPRIME para a caderneta: a loja nova NASCE EM PREPARO.
 * Roda contra o Postgres EFÊMERO com as migrations aplicadas do zero (rodar-isolado.cjs, clone exclusivo; nunca banco real).
 *
 * O SQL NÃO É DIGITADO AQUI: vem do próprio gerador (sqlDaCaderneta, e a saída REAL do comando `--lote`), e é EXECUTADO como o
 * MCP o executa: o script inteiro numa chamada só (protocolo simples, vários comandos). Decisão de origem: DECISAO-ENTRADA-DE-LOJA-02-12
 * (equipe/escala-de-assinantes), tarefa 2: BEGIN; INSERT sem ON CONFLICT; frota_mudar_estado ativa -> adormecida; COMMIT.
 *
 * O QUE SE PROVA (cada item vira um mutante do script que a prova tem de derrubar):
 *   (A) loja nova: existe, estado adormecida, estado_sha = o --sha, UM rastro no histórico (de ativa para adormecida, motivo
 *       padrão "loja nova em preparo"), a coluna ativa segue true, nome com aspas simples gravado inteiro;
 *   (B) repetir o script de loja que JÁ ESTÁ ATIVA (no portão): erro 23505, a transação desfaz e a loja CONTINUA ativa, sem rastro
 *       (com ON CONFLICT DO NOTHING a porta a poria para dormir: o achado da revisão Opus);
 *       repetir o de loja já em preparo: 23505, nada muda (o rastro continua um só);
 *   (C) ref da IKCOUS ou da Savy: o gerador imprime, o banco RECUSA (NUNCA_DORME) e nada fica (nem o INSERT); o comando recusa antes,
 *       no planejamento (saída 1, sem SQL);
 *   (D) lote de 3 (saída real do `--lote`): 3 transações, 3 lojas adormecidas, 3 rastros; uma que já existe falha SOZINHA (23505) e
 *       não desfaz nem impede as outras;
 *   (E) um observador (outra conexão) executando o script comando a comando NUNCA vê a loja ativa, nem no meio, nem depois do COMMIT.
 *
 * MUTANTES (mortos pelo motivo certo): ON CONFLICT DO NOTHING; sem a mudança de estado; mudança de estado FORA da transação;
 * motivo errado; lote que adormece só a primeira loja; INSERT sem BEGIN/COMMIT com a porta antes (ordem trocada).
 *
 * USO: node tests/banco/rodar-isolado.cjs tests/banco/o-cadastro-da-loja-nasce-em-preparo-viva.cjs
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { Client } = require("pg");
const {
  falhar,
  lerDatabaseUrlEfemera,
  anexarAoSummary,
} = require("./efemero.cjs");

const SHA = "7".repeat(40);
const CAF = "cafkrminfnokvgjqtkle";
const SAVY = "gnjsrucsmjkajijrakzr";
const CHAVE_PUBLICA = "sb_publishable_prova_preparo";
const MOTIVO = "por cadastro-da-loja: loja nova em preparo";
const MJS = path.resolve(__dirname, "../../scripts/frota/cadastro-da-loja.mjs");

let contador = 0;
/** Uma loja inventada, com slug e ref únicos nesta execução (o ref são 20 letras minúsculas). */
function fichaNova(extra = {}) {
  const n = ++contador;
  const letras = String(1000 + n)
    .split("")
    .map((d) => String.fromCharCode(97 + Number(d)))
    .join("");
  return {
    slug: `prova-preparo-${n}`,
    nome: `Loja de prova ${n}`,
    dominio: `prova-preparo-${n}.vercel.app`,
    ref: `provapreparoxxxx${letras}`,
    chavePublica: CHAVE_PUBLICA,
    ...extra,
  };
}

const linhaDe = async (c, slug) =>
  (
    await c.query(
      "SELECT id, nome, dominio_publico, project_ref, supabase_url, publishable_key, ativa, estado, estado_desde::text AS desde, estado_sha FROM public.frota_lojas WHERE id = $1",
      [slug],
    )
  ).rows[0] ?? null;
const historicoDe = async (c, slug) =>
  (
    await c.query(
      "SELECT loja_id, project_ref, de, para, sha, motivo, quem FROM public.frota_estado_historico WHERE loja_id = $1 ORDER BY id",
      [slug],
    )
  ).rows;

/** Roda o script como o MCP: uma chamada só. Erro = o que o banco devolveu; a conexão volta ao limpo (ROLLBACK), como o MCP. */
async function rodar(c, script) {
  try {
    await c.query(script);
    return null;
  } catch (e) {
    await c.query("ROLLBACK");
    return e;
  }
}

/** Os comandos do script, na ordem (um comando termina na linha que acaba em ';'): BEGIN; INSERT (2 linhas); porta; COMMIT; */
function comandosDo(script) {
  const comandos = [];
  let atual = [];
  for (const linha of script.split("\n")) {
    atual.push(linha);
    if (linha.trimEnd().endsWith(";")) {
      comandos.push(atual.join("\n"));
      atual = [];
    }
  }
  assert.deepEqual(atual, [], "sobrou texto depois do último ';'");
  return comandos;
}

/** Os scripts de cada loja da saída REAL do comando (--lote), na ordem do lote. */
function scriptsDaSaida(saida) {
  const lista = [];
  for (const bloco of saida.split("=== SQL da caderneta: ").slice(1)) {
    const slug = bloco.split("\n")[0];
    const m = bloco.match(/^BEGIN;\n[\s\S]*?^COMMIT;$/m);
    assert.ok(m, `a saída do lote não traz o script de ${slug}`);
    lista.push({ slug, script: m[0] });
  }
  return lista;
}

/**
 * Os MUTANTES: cada um recebe o script REAL (já gerado) e o índice da loja no lote, e devolve o script com um defeito plantado.
 * O mutante "certo" é a identidade: é o que o gerador imprime hoje.
 */
const MUTANTES = {
  certo: (s) => s,
  "ON CONFLICT DO NOTHING": (s) =>
    s.replace(/, true\);\n/, ", true)\nON CONFLICT (id) DO NOTHING;\n"),
  "sem a mudança de estado": (s) =>
    s.replace(/^SELECT \* FROM public\.frota_mudar_estado.*\n/m, ""),
  "mudança de estado FORA da transação": (s) => {
    const porta = s.match(/^SELECT \* FROM public\.frota_mudar_estado.*$/m)[0];
    return `${s.replace(`${porta}\n`, "")}\n${porta}`;
  },
  "motivo errado": (s) =>
    s.replace("loja nova em preparo", "assinatura vencida"),
  "lote que adormece só a primeira": (s, i) =>
    i === 0
      ? s
      : s.replace(/^SELECT \* FROM public\.frota_mudar_estado.*\n/m, ""),
};

async function main() {
  const url = lerDatabaseUrlEfemera();
  const c = new Client({ connectionString: url });
  const obs = new Client({ connectionString: url });
  await c.connect();
  await obs.connect();
  const cad = await import(pathToFileURL(MJS).href);
  const gerar = (ficha) => cad.sqlDaCaderneta({ ...ficha, sha: SHA }).script;
  let provas = 0;
  let mortos = 0;

  // As CENAS: cada uma recebe o mutante e levanta AssertionError se o contrato do script não vale.
  const cenas = {
    async A(mut) {
      const f = fichaNova({ nome: 'Loja d\'Ana; "nova"' });
      const erro = await rodar(c, mut(gerar(f), 0));
      assert.equal(
        erro,
        null,
        `A: o script falhou no banco (${erro?.code}) ${erro?.message}`,
      );
      const l = await linhaDe(c, f.slug);
      assert.ok(l, "A: a loja não existe");
      assert.equal(
        l.estado,
        "adormecida",
        "A: a loja deveria nascer adormecida (em preparo)",
      );
      assert.equal(l.estado_sha, SHA, "A: o estado_sha é o --sha");
      assert.equal(
        l.ativa,
        true,
        "A: a coluna ativa segue true; só o estado muda",
      );
      assert.equal(
        l.nome,
        f.nome,
        "A: o nome com aspas e ponto e vírgula entra inteiro",
      );
      assert.equal(l.supabase_url, `https://${f.ref}.supabase.co`);
      assert.equal(l.publishable_key, CHAVE_PUBLICA);
      const h = await historicoDe(c, f.slug);
      assert.equal(h.length, 1, "A: um rastro só");
      assert.deepEqual(
        {
          de: h[0].de,
          para: h[0].para,
          sha: h[0].sha,
          motivo: h[0].motivo,
          ref: h[0].project_ref,
        },
        {
          de: "ativa",
          para: "adormecida",
          sha: SHA,
          motivo: MOTIVO,
          ref: f.ref,
        },
        "A: o rastro de em preparo, com o motivo padrão",
      );
      assert.match(
        h[0].motivo,
        /loja nova em preparo$/,
        "A: o motivo termina em 'loja nova em preparo'",
      );
      assert.equal(
        (await linhaDe(obs, f.slug)).estado,
        "adormecida",
        "A: outra conexão vê adormecida",
      );
    },

    async B(mut) {
      // loja JÁ ATIVA no portão (nascida pela semente, como as de produção) e a mesma ficha repetida pelo script
      const f = fichaNova();
      await c.query(
        "INSERT INTO public.frota_lojas (id, nome, dominio_publico, project_ref, supabase_url, publishable_key, ativa) VALUES ($1, $2, $3, $4, $5, $6, true)",
        [
          f.slug,
          f.nome,
          f.dominio,
          f.ref,
          `https://${f.ref}.supabase.co`,
          CHAVE_PUBLICA,
        ],
      );
      const antes = await linhaDe(c, f.slug);
      assert.equal(antes.estado, "ativa");
      const erro = await rodar(c, mut(gerar(f), 0));
      assert.equal(
        erro?.code,
        "23505",
        `B: repetir o cadastro de loja que já existe deve estourar 23505 (veio ${erro?.code ?? "nada"})`,
      );
      assert.deepEqual(
        await linhaDe(c, f.slug),
        antes,
        "B: a loja que já estava ativa NÃO pode mudar",
      );
      assert.deepEqual(await historicoDe(c, f.slug), [], "B: nenhum rastro");
      // a loja já em preparo: repetir também falha e não mexe no rastro
      const g = fichaNova();
      assert.equal(await rodar(c, gerar(g)), null);
      const depoisDeNascer = await linhaDe(c, g.slug);
      const rastros = await historicoDe(c, g.slug);
      const erro2 = await rodar(c, mut(gerar(g), 0));
      assert.equal(
        erro2?.code,
        "23505",
        `B: repetir o cadastro de loja em preparo deve estourar 23505 (veio ${erro2?.code ?? "nada"})`,
      );
      assert.deepEqual(
        await linhaDe(c, g.slug),
        depoisDeNascer,
        "B: a loja em preparo não muda",
      );
      assert.deepEqual(
        await historicoDe(c, g.slug),
        rastros,
        "B: o rastro continua um só",
      );
    },

    async C(mut) {
      // o ref de uma loja que nunca dorme: o gerador só imprime; quem recusa é o banco, e NADA fica (nem o INSERT)
      for (const ref of [CAF, SAVY]) {
        const f = fichaNova({ ref });
        const erro = await rodar(c, mut(gerar(f), 0));
        assert.match(
          erro?.message ?? "(o banco aceitou)",
          /FROTA_ESTADO_LOJA_QUE_NUNCA_DORME/,
          `C: ${ref} deve ser recusado pela porta`,
        );
        assert.equal(
          await linhaDe(c, f.slug),
          null,
          `C: o INSERT de ${ref} não pode sobrar (a transação desfaz tudo)`,
        );
        assert.deepEqual(await historicoDe(c, f.slug), []);
      }
    },

    async D(mut) {
      // o lote REAL: 3 lojas pela saída do comando; a 2ª já existe ativa na caderneta
      const fichas = [fichaNova(), fichaNova(), fichaNova()];
      const arquivo = path.join(
        os.tmpdir(),
        `lote-em-preparo-${process.pid}-${contador}.json`,
      );
      fs.writeFileSync(
        arquivo,
        JSON.stringify(
          fichas.map((f) => ({
            loja: f.slug,
            projeto: f.ref,
            nome: f.nome,
            chavePublica: CHAVE_PUBLICA,
          })),
        ),
      );
      let r;
      try {
        r = cad.executar(["--lote", arquivo, "--sha", SHA]);
      } finally {
        fs.rmSync(arquivo, { force: true });
      }
      assert.equal(
        r.codigo,
        0,
        `D: o comando recusou o lote: ${r.erros.join(" | ")}`,
      );
      const blocos = scriptsDaSaida(r.saida.join("\n"));
      assert.deepEqual(
        blocos.map((b) => b.slug),
        fichas.map((f) => f.slug),
      );
      const jaExiste = fichas[1];
      await c.query(
        "INSERT INTO public.frota_lojas (id, nome, dominio_publico, project_ref, supabase_url, publishable_key, ativa) VALUES ($1, $2, $3, $4, $5, $6, true)",
        [
          jaExiste.slug,
          jaExiste.nome,
          jaExiste.dominio,
          jaExiste.ref,
          `https://${jaExiste.ref}.supabase.co`,
          CHAVE_PUBLICA,
        ],
      );
      const antesDaExistente = await linhaDe(c, jaExiste.slug);
      const erros = [];
      for (const [i, b] of blocos.entries())
        erros.push(await rodar(c, mut(b.script, i)));
      assert.equal(
        erros[1]?.code,
        "23505",
        "D: a loja que já existe falha sozinha com 23505",
      );
      assert.equal(erros[0], null, `D: a 1ª loja entra (${erros[0]?.message})`);
      assert.equal(
        erros[2],
        null,
        `D: a 3ª loja entra mesmo depois da falha da 2ª (${erros[2]?.message})`,
      );
      for (const i of [0, 2]) {
        const l = await linhaDe(c, fichas[i].slug);
        assert.equal(
          l?.estado,
          "adormecida",
          `D: a loja ${i + 1} do lote deveria estar adormecida (em preparo)`,
        );
        assert.equal(
          (await historicoDe(c, fichas[i].slug)).length,
          1,
          `D: a loja ${i + 1} tem um rastro`,
        );
      }
      assert.deepEqual(
        await linhaDe(c, jaExiste.slug),
        antesDaExistente,
        "D: a que já existia não mudou",
      );
      assert.deepEqual(await historicoDe(c, jaExiste.slug), []);
      const ativas = (
        await c.query(
          "SELECT id FROM public.frota_lojas WHERE id = ANY($1) AND estado = 'ativa'",
          [[fichas[0].slug, fichas[2].slug]],
        )
      ).rows;
      assert.deepEqual(ativas, [], "D: nenhuma loja nova do lote ficou ativa");
    },

    async E(mut) {
      // o observador executa o script comando a comando e olha a loja depois de cada um
      const f = fichaNova();
      const comandos = comandosDo(mut(gerar(f), 0));
      const vistos = [];
      try {
        for (const cmd of comandos) {
          await c.query(cmd);
          vistos.push([
            cmd.split("\n")[0].slice(0, 40),
            (await linhaDe(obs, f.slug))?.estado ?? null,
          ]);
        }
      } catch (e) {
        await c.query("ROLLBACK").catch(() => {});
        throw e;
      }
      const ativa = vistos.find(([, estado]) => estado === "ativa");
      assert.equal(
        ativa,
        undefined,
        `E: o observador viu a loja ATIVA depois de "${ativa?.[0]}": o portão a cobraria pronta`,
      );
      assert.equal(
        vistos.at(-1)[1],
        "adormecida",
        "E: a primeira e a única coisa que o observador vê é adormecida",
      );
    },
  };

  const prova = async (nome, fn) => {
    try {
      await fn();
    } catch (e) {
      console.error(`FALHOU: ${nome}`);
      throw e;
    }
    provas++;
    console.log(`ok - ${nome}`);
  };

  try {
    // Semente: a caderneta não precisa de mais nada; o histórico nasce vazio no clone.
    assert.equal(
      (
        await c.query(
          "SELECT count(*)::int AS n FROM public.frota_estado_historico",
        )
      ).rows[0].n,
      0,
    );

    // O script real passa em TODAS as cenas.
    await prova(
      "(A) loja nova: adormecida, rastro com o motivo padrão, nome inteiro",
      () => cenas.A(MUTANTES.certo),
    );
    await prova(
      "(B) repetir o cadastro: 23505 e a loja que já estava lá (ativa ou em preparo) não muda",
      () => cenas.B(MUTANTES.certo),
    );
    await prova(
      "(C) ref da IKCOUS ou da Savy: o banco recusa e nada fica",
      () => cenas.C(MUTANTES.certo),
    );
    await prova(
      "(D) lote de 3: 3 transações; a que já existe falha sozinha, as outras entram adormecidas",
      () => cenas.D(MUTANTES.certo),
    );
    await prova(
      "(E) o observador nunca vê a loja ativa, comando a comando",
      () => cenas.E(MUTANTES.certo),
    );

    // O comando recusa a loja protegida no PLANEJAMENTO: saída 1, nenhum SQL, nada de rede.
    await prova(
      "(C') o comando recusa o ref da IKCOUS e da Savy antes de imprimir qualquer SQL",
      () => {
        for (const ref of [CAF, SAVY]) {
          const r = cad.executar([
            "--loja",
            "prova-protegida",
            "--projeto",
            ref,
            "--nome",
            "Protegida",
            "--chave-publica",
            CHAVE_PUBLICA,
            "--sha",
            SHA,
          ]);
          assert.equal(
            r.codigo,
            1,
            `o ref ${ref} deveria ser recusado: ${r.saida.join("|")}`,
          );
          assert.match(r.erros.join("\n"), /RECUSADO/);
          assert.ok(
            !r.saida.join("\n").includes("INSERT INTO"),
            "recusado não imprime SQL",
          );
        }
      },
    );

    // MUTANTES: o script com UM defeito plantado tem de derrubar a cena que cuida dele (pelo motivo certo).
    const mutante = async (nome, cena, fragmento) => {
      const erro = await cenas[cena](MUTANTES[nome]).then(
        () => null,
        (e) => e,
      );
      assert.ok(
        erro,
        `mutante "${nome}" SOBREVIVEU à cena ${cena}: a prova não o derrubou`,
      );
      assert.ok(
        erro instanceof assert.AssertionError,
        `mutante "${nome}": erro que não é de asserção: ${erro.stack}`,
      );
      assert.match(
        erro.message,
        fragmento,
        `mutante "${nome}" morreu pelo motivo errado: ${erro.message}`,
      );
      mortos++;
      console.log(`ok - mutante morto (${cena}): ${nome}`);
    };
    await mutante(
      "ON CONFLICT DO NOTHING",
      "B",
      /repetir o cadastro de loja que já existe deve estourar 23505/,
    );
    await mutante("sem a mudança de estado", "A", /deveria nascer adormecida/);
    await mutante(
      "mudança de estado FORA da transação",
      "C",
      /o INSERT de .* não pode sobrar/,
    );
    await mutante(
      "mudança de estado FORA da transação",
      "E",
      /o observador viu a loja ATIVA/,
    );
    await mutante(
      "motivo errado",
      "A",
      /o rastro de em preparo, com o motivo padrão/,
    );
    await mutante(
      "lote que adormece só a primeira",
      "D",
      /deveria estar adormecida/,
    );

    console.log(
      `\no-cadastro-da-loja-nasce-em-preparo-viva: ${provas} provas ok; ${mortos} mutantes mortos`,
    );
    anexarAoSummary(
      "Cadastro da loja nasce em preparo (PG17)",
      `${provas} provas, ${mortos} mutantes mortos.`,
    );
  } finally {
    await c.end().catch(() => {});
    await obs.end().catch(() => {});
  }
}

main().catch((e) => falhar("CADASTRO_EM_PREPARO", e.stack || e.message));
