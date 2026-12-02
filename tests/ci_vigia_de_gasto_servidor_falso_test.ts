// @ts-nocheck
/* eslint-disable security/detect-object-injection -- dublês de teste: as chaves vêm de constantes e de refs/dias montados no próprio arquivo, nunca de entrada externa. */
/**
 * O vigia de gasto do Supabase (02/12/2026): o conjunto inteiro (coleta de
 * verdade + regras + mensagem) contra um SERVIDOR FALSO local (`node:http`,
 * `tests/fixtures/vigia-de-gasto/servidor-falso.ts`, porta escolhida pelo
 * sistema, só em 127.0.0.1) que devolve o formato da OpenAPI para 300 projetos
 * fictícios, um deles com um robô puxando saída de dados. Nenhuma rede de
 * verdade, nenhum token de verdade, nenhuma loja.
 *
 * Na tarefa T1 este arquivo trazia um ESQUELETO de coleta (uma cópia só de
 * teste); a coleta de verdade (T2, `coletar.mjs`) o substituiu, para o teste e o
 * programa não poderem divergir. Aqui se prova, em 300 projetos:
 *  - o culpado (o robô) é NOMEADO no aviso;
 *  - a lista de projetos de 3 páginas de 100 é lida inteira;
 *  - a janela de logs pedida nunca passa de 24 h (o limite do endpoint);
 *  - cada projeto recebe, por rodada, no máximo 1 pedido em cada endpoint (o
 *    limite oficial é de 30 por minuto por endpoint e projeto);
 *  - 429 e 401 de uma loja deixam o vigia CEGO e dizem qual loja e qual etapa;
 *  - o token de teste nunca aparece em nenhuma saída.
 * Os casos finos da coleta (reposição de dia, estado, limitador, mutantes) estão
 * em tests/ci_vigia_de_gasto_coletar_test.ts.
 */
import {
  fromFileUrl,
  join,
  toFileUrl,
} from "https://deno.land/std@0.177.0/path/mod.ts";
import {
  assert,
  assertEquals,
  assertNotMatch,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  GB,
  SLUG,
  TOKEN_FALSO,
  refs,
  subirServidor,
} from "./fixtures/vigia-de-gasto/servidor-falso.ts";

const RAIZ = fromFileUrl(new URL("..", import.meta.url));
const pasta = join(RAIZ, "scripts/ci/vigia-de-gasto");
const coletar = await import(toFileUrl(join(pasta, "coletar.mjs")).href);
const mensagem = await import(toFileUrl(join(pasta, "mensagem.mjs")).href);

const SEM_SANITIZAR = { sanitizeOps: false, sanitizeResources: false };
const HOJE = "2026-12-15";

const REFS = refs(300);
const ROBO = REFS[137];
const COM_429 = REFS[10];
const COM_401 = REFS[20];

/** Histórico: 13 dias (1º a 13/12) de tráfego normal, o que o vigia já guardou. */
function historicoNormal() {
  const dias = {};
  for (let d = 1; d <= 13; d++) {
    const chave = `2026-12-${String(d).padStart(2, "0")}`;
    dias[chave] = {
      lojas: Object.fromEntries(
        REFS.map((r) => [
          r,
          { bytesSemCache: 0.018 * GB, bytesComCache: 0.002 * GB, funcoes: 10 },
        ]),
      ),
    };
  }
  return {
    situacao: "baixado",
    texto: JSON.stringify({ versao: 1, desde: "2026-12-01", dias }),
  };
}

/** Uma rodada de verdade contra o servidor, com 300 lojas e histórico normal. */
async function rodada(s) {
  return await coletar.rodar({
    env: { SUPABASE_ACCESS_TOKEN_VIGIA: TOKEN_FALSO },
    hoje: HOJE,
    slug: SLUG,
    historico: historicoNormal(),
    base: s.base,
    limitador: coletar.criarLimitador({ porMinuto: 1_000_000 }),
  });
}

Deno.test(
  "servidor falso: o robô é nomeado entre 300 lojas e o dia fechado é lido em 3 páginas",
  SEM_SANITIZAR,
  async () => {
    const s = await subirServidor({ refs: REFS, robo: ROBO });
    try {
      const inicio = Date.now();
      const r = await rodada(s);
      const m = r.mensagem;

      assertEquals(r.coletou, true);
      assertEquals(r.resultado.nLojas, 300);
      assertEquals(r.resultado.veredito, "vermelho");
      const pico = r.resultado.alarmes.find(
        (a) => a.regra === "ritmo" && a.motivo === "pico",
      );
      assert(pico, "o pico do robô tem de alarmar");
      assertEquals(
        pico.culpadas[0].ref,
        ROBO,
        "o culpado é o primeiro da lista",
      );
      assertEquals(pico.culpadas.length, 3);
      assertStringIncludes(m.corpoDaIssue, `${ROBO} (40,0 GB)`);
      assertStringIncludes(m.titulo, "saída de dados de ontem");

      // a lista de projetos veio em 3 páginas de 100
      assertEquals(
        s.pedidos.filter((p) => p.endpoint === "projetos").length,
        3,
      );
      // a janela de logs nunca passou de 24 h
      assert(
        s.janelas.length === 600 && s.janelas.every((h) => h === 24),
        `janelas: ${[...new Set(s.janelas)]}`,
      );
      // por rodada, cada projeto recebe no máximo 1 pedido em cada endpoint
      const contagem = new Map();
      for (const p of s.pedidos.filter((x) => x.ref)) {
        const k = `${p.ref}|${p.endpoint}|${p.dia}`;
        contagem.set(k, (contagem.get(k) ?? 0) + 1);
      }
      assertEquals(Math.max(...contagem.values()), 1);
      assertEquals(s.pedidos.length, 3 + 300 * 3);
      // concorrência limitada ao que a coleta promete
      assert(s.maxSimultaneos() <= 8, `simultâneos: ${s.maxSimultaneos()}`);
      // 300 lojas cabem folgado
      assert(Date.now() - inicio < 15_000, `demorou ${Date.now() - inicio} ms`);
    } finally {
      await s.fechar();
    }
  },
);

Deno.test(
  "servidor falso: sem robô, 300 lojas calmas dão verde",
  SEM_SANITIZAR,
  async () => {
    const s = await subirServidor({ refs: REFS });
    try {
      const r = await rodada(s);
      assertEquals(r.resultado.nLojas, 300);
      assertEquals(r.resultado.veredito, "verde");
      assertEquals(r.resultado.alarmes, []);
      // 300 lojas x 0,02 GB x 14 dias = 84 GB no ciclo: abaixo da cota, extra zero
      assertEquals(r.resultado.extra.totalUsd, 0);
    } finally {
      await s.fechar();
    }
  },
);

Deno.test(
  "servidor falso: 429 e 401 de uma loja deixam o vigia cego e dizem qual loja e qual etapa",
  SEM_SANITIZAR,
  async () => {
    const s = await subirServidor({
      refs: REFS,
      falhas: {
        [COM_429]: { endpoint: "logs:saida", status: 429 },
        [COM_401]: { endpoint: "addons", status: 401 },
      },
    });
    try {
      const r = await rodada(s);
      assertEquals(r.resultado.veredito, "vermelho");
      const cego = r.resultado.alarmes.find((a) => a.regra === "cego");
      assert(cego);
      const falhasVistas = cego.motivos.filter(
        (m) => m.tipo === "falha-de-leitura",
      );
      assertEquals(
        falhasVistas.map((f) => [f.ref, f.etapa, f.status]).sort(),
        [
          [COM_401, "addons", 401],
          [COM_429, "logs", 429],
        ].sort(),
      );
      // a loja sem a leitura do dia também fica sem registro de ontem
      assert(
        cego.motivos.some(
          (m) => m.tipo === "sem-registro-do-dia" && m.ref === COM_429,
        ),
      );
      // a que falhou nos adicionais não vira "sem adicionais" em dobro
      assert(
        !cego.motivos.some(
          (m) => m.tipo === "sem-adicionais" && m.ref === COM_401,
        ),
      );
      const m = r.mensagem;
      assertEquals(m.titulo, "Supabase: o vigia de gasto ficou cego");
      assertStringIncludes(
        m.corpoDaIssue,
        "2 leituras falharam (HTTP 401: 1, HTTP 429: 1).",
      );
    } finally {
      await s.fechar();
    }
  },
);

Deno.test(
  "servidor falso: o token de teste nunca aparece em nenhuma saída",
  SEM_SANITIZAR,
  async () => {
    const s = await subirServidor({
      refs: REFS,
      falhas: { [COM_429]: { endpoint: "logs:saida", status: 429 } },
    });
    try {
      const r = await rodada(s);
      const m = mensagem.formatarResultado(r.resultado);
      for (const texto of [
        JSON.stringify(r.resultado),
        JSON.stringify(r.estado),
        m.titulo,
        m.resumo,
        m.corpoDaIssue ?? "",
        coletar.textoDoAviso(r),
      ]) {
        assertNotMatch(texto, /token-de-teste/);
      }
      // o nome da loja do servidor também não passou da leitura
      for (const texto of [
        JSON.stringify(r.resultado),
        JSON.stringify(r.estado),
        m.resumo,
        m.corpoDaIssue ?? "",
      ]) {
        assertNotMatch(texto, /loja-ficticia/);
      }
    } finally {
      await s.fechar();
    }
  },
);

Deno.test(
  "servidor falso: sem o cabeçalho de autorização a leitura volta 401 e vira falha",
  SEM_SANITIZAR,
  async () => {
    const s = await subirServidor();
    try {
      const r = await fetch(`${s.base}/v1/projects/${REFS[0]}/billing/addons`);
      assertEquals(r.status, 401);
      await r.text();
    } finally {
      await s.fechar();
    }
  },
);
