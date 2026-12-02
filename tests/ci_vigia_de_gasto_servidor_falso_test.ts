// @ts-nocheck
/* eslint-disable security/detect-object-injection -- dublês de teste: as chaves vêm de constantes e de refs/dias montados no próprio arquivo, nunca de entrada externa. */
/**
 * O vigia de gasto do Supabase (02/12/2026), parte T1: o conjunto inteiro (leitura
 * + regras + mensagem) contra um SERVIDOR FALSO local (`node:http`, porta
 * escolhida pelo sistema, só em 127.0.0.1) que devolve o formato da OpenAPI para
 * 300 projetos fictícios, um deles com um robô puxando saída de dados. Nenhuma
 * rede de verdade, nenhum token de verdade, nenhuma loja.
 *
 * O `coletar` deste arquivo é só um ESQUELETO DE TESTE (faz os GET, passa o JSON
 * para a leitura e anota falhas). A coleta de verdade, com limite de pedidos por
 * minuto, estado e workflow, é a tarefa seguinte (T2); aqui ele serve para provar
 * que as peças puras se encaixam no formato que a API entrega:
 *  - o culpado (o robô) é NOMEADO no aviso, em 300 projetos;
 *  - a lista de projetos de 3 páginas de 100 é lida inteira;
 *  - a janela de logs pedida nunca passa de 24 h (o limite do endpoint);
 *  - cada projeto recebe, por rodada, no máximo 1 pedido em cada endpoint (o
 *    limite oficial é de 30 por minuto por endpoint e projeto);
 *  - 429 e 401 de uma loja deixam o vigia CEGO e dizem qual loja e qual etapa;
 *  - o token de teste nunca aparece em nenhuma saída.
 */
import { createServer } from "node:http";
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

const RAIZ = fromFileUrl(new URL("..", import.meta.url));
const pasta = join(RAIZ, "scripts/ci/vigia-de-gasto");
const regras = await import(toFileUrl(join(pasta, "regras.mjs")).href);
const leitura = await import(toFileUrl(join(pasta, "leitura.mjs")).href);
const mensagem = await import(toFileUrl(join(pasta, "mensagem.mjs")).href);

const SEM_SANITIZAR = { sanitizeOps: false, sanitizeResources: false };
const GB = 1e9;
const SLUG = "abcdefghijorgcentral";
// O token é montado em tempo de execução e não tem o formato de um token real.
const TOKEN_FALSO = `token-de-teste-${"x9".repeat(10)}`;
const HOJE = "2026-12-15";
const ONTEM = "2026-12-14";

/** 300 refs inventados de 20 letras: 17 "a" e 3 letras que contam de 0 a 299. */
const letra = (n) => String.fromCharCode(97 + n);
const refDe = (i) =>
  `${"a".repeat(17)}${letra(Math.floor(i / 676) % 26)}${letra(Math.floor(i / 26) % 26)}${letra(i % 26)}`;
const REFS = Array.from({ length: 300 }, (_, i) => refDe(i));
const ROBO = REFS[137];
const COM_429 = REFS[10];
const COM_401 = REFS[20];

/** Sobe o servidor falso. `comportamento` troca o que algumas lojas respondem. */
async function subirServidor({ robo = ROBO, falhas = {} } = {}) {
  const pedidos = []; // { endpoint, ref }
  const janelas = []; // duração em horas de cada janela de logs
  let simultaneos = 0;
  let maxSimultaneos = 0;
  const servidor = createServer((req, res) => {
    simultaneos += 1;
    maxSimultaneos = Math.max(maxSimultaneos, simultaneos);
    const url = new URL(req.url, "http://127.0.0.1");
    const responder = (status, corpo) => {
      // um pequeno atraso, para a concorrência existir de verdade
      setTimeout(() => {
        simultaneos -= 1;
        res.writeHead(status, {
          "content-type": "application/json",
          connection: "close",
        });
        res.end(typeof corpo === "string" ? corpo : JSON.stringify(corpo));
      }, 2);
    };
    if (req.headers.authorization !== `Bearer ${TOKEN_FALSO}`) {
      return responder(401, { message: "sem autorização" });
    }
    const lista = url.pathname.match(
      /^\/v1\/organizations\/([^/]+)\/projects$/,
    );
    if (lista) {
      pedidos.push({ endpoint: "projetos", ref: null });
      const limit = Number(url.searchParams.get("limit"));
      const offset = Number(url.searchParams.get("offset"));
      return responder(200, {
        projects: REFS.slice(offset, offset + limit).map((ref) => ({
          ref,
          name: `loja-ficticia-${ref.slice(17)}`,
          status: "ACTIVE_HEALTHY",
          databases: [{ type: "PRIMARY", disk_volume_size_gb: 8 }],
        })),
        pagination: { count: REFS.length, limit, offset },
      });
    }
    const projeto = url.pathname.match(/^\/v1\/projects\/([a-z]{20})\/(.+)$/);
    if (!projeto) return responder(404, { message: "não existe" });
    const [, ref, resto] = projeto;
    const endpoint = resto.startsWith("analytics")
      ? `logs:${url.searchParams.get("consulta")}`
      : "addons";
    pedidos.push({ endpoint, ref });
    if (falhas[ref] === endpoint) {
      return responder(ref === COM_429 ? 429 : 401, { message: "recusado" });
    }
    if (resto.startsWith("analytics")) {
      const ini = Date.parse(url.searchParams.get("iso_timestamp_start"));
      const fim = Date.parse(url.searchParams.get("iso_timestamp_end"));
      janelas.push((fim - ini) / 3_600_000);
      if (fim - ini > 24 * 3_600_000) {
        return responder(400, {
          result: [],
          error: { code: 400, message: "janela maior que 24 horas" },
        });
      }
      if (url.searchParams.get("consulta") === "funcoes") {
        return responder(200, { result: [{ chamadas: "10" }] });
      }
      const gb = ref === robo ? 40 : 0.02;
      return responder(200, {
        result: [
          {
            cf_cache_status: "MISS",
            bytes: String(Math.round(gb * GB * 0.9)),
            pedidos: "500",
          },
          {
            cf_cache_status: "HIT",
            bytes: String(Math.round(gb * GB * 0.1)),
            pedidos: "100",
          },
        ],
      });
    }
    return responder(200, {
      selected_addons: [
        {
          type: "compute_instance",
          variant: {
            id: "ci_micro",
            name: "Micro",
            price: {
              type: "usage",
              interval: "hourly",
              amount: 0.01344,
              description: "Micro",
            },
          },
        },
      ],
      available_addons: [],
    });
  });
  await new Promise((ok) => servidor.listen(0, "127.0.0.1", ok));
  const { port } = servidor.address();
  return {
    base: `http://127.0.0.1:${port}`,
    pedidos,
    janelas,
    maxSimultaneos: () => maxSimultaneos,
    fechar: () =>
      new Promise((ok) => {
        servidor.close(ok);
        servidor.closeAllConnections?.();
      }),
  };
}

/** Esqueleto de teste da coleta: GET + leitura, no máximo 8 projetos por vez. */
async function coletar(base) {
  const cabecalho = { authorization: `Bearer ${TOKEN_FALSO}` };
  const falhas = [];
  const paginas = [];
  for (let offset = 0; ; offset += 100) {
    const r = await fetch(
      `${base}/v1/organizations/${SLUG}/projects?limit=100&offset=${offset}`,
      { headers: cabecalho },
    );
    const lida = leitura.lerPaginaDeProjetos(JSON.parse(await r.text()));
    paginas.push(lida);
    if (lida.erro || offset + 100 >= lida.total) break;
  }
  const juntas = leitura.juntarPaginasDeProjetos(paginas);
  assertEquals(juntas.erro, undefined);
  const refs = juntas.projetos.map((p) => p.ref);

  const janela = `iso_timestamp_start=${ONTEM}T00:00:00Z&iso_timestamp_end=${HOJE}T00:00:00Z`;
  const adicionais = {};
  const doDia = {};
  const ler = async (ref, etapa, caminho, lerCorpo) => {
    const r = await fetch(`${base}/v1/projects/${ref}/${caminho}`, {
      headers: cabecalho,
    });
    const texto = await r.text();
    if (!r.ok) {
      falhas.push({ ref, etapa, status: r.status });
      return null;
    }
    const json = leitura.lerJson(texto);
    const lido = json.erro ? json : lerCorpo(json.valor);
    if (lido.erro) {
      falhas.push({ ref, etapa, status: null });
      return null;
    }
    return lido;
  };
  const fila = [...refs];
  const trabalhador = async () => {
    for (let ref = fila.shift(); ref; ref = fila.shift()) {
      const saida = await ler(
        ref,
        "logs",
        `analytics/endpoints/logs?consulta=saida&${janela}`,
        leitura.lerLogsDeSaida,
      );
      const funcoes = await ler(
        ref,
        "funcoes",
        `analytics/endpoints/logs?consulta=funcoes&${janela}`,
        leitura.lerLogsDeFuncoes,
      );
      const add = await ler(
        ref,
        "addons",
        "billing/addons",
        leitura.lerAdicionais,
      );
      if (saida && funcoes) {
        doDia[ref] = {
          bytesSemCache: saida.bytesSemCache,
          bytesComCache: saida.bytesComCache,
          funcoes: funcoes.funcoes,
        };
      }
      if (add) adicionais[ref] = add.adicionais;
    }
  };
  await Promise.all(Array.from({ length: 8 }, trabalhador));
  return { projetos: juntas.projetos, doDia, adicionais, falhas };
}

/** Estado: 13 dias de 1º a 13/12 com tráfego normal + o dia fechado que veio da coleta. */
function estadoComOntem(doDia) {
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
  dias[ONTEM] = { lojas: doDia };
  return { dias };
}

function rodada(coleta, extra = {}) {
  return regras.avaliar({
    hoje: HOJE,
    estado: estadoComOntem(coleta.doDia),
    projetos: coleta.projetos,
    adicionais: coleta.adicionais,
    falhas: coleta.falhas,
    ...extra,
  });
}

Deno.test(
  "servidor falso: o robô é nomeado entre 300 lojas e o dia fechado é lido em 3 páginas",
  SEM_SANITIZAR,
  async () => {
    const s = await subirServidor();
    try {
      const inicio = Date.now();
      const coleta = await coletar(s.base);
      const r = rodada(coleta);
      const m = mensagem.formatarResultado(r);

      assertEquals(r.nLojas, 300);
      assertEquals(coleta.falhas, []);
      assertEquals(r.veredito, "vermelho");
      const pico = r.alarmes.find(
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
        contagem.set(
          `${p.ref}|${p.endpoint}`,
          (contagem.get(`${p.ref}|${p.endpoint}`) ?? 0) + 1,
        );
      }
      assertEquals(Math.max(...contagem.values()), 1);
      assertEquals(s.pedidos.length, 3 + 300 * 3);
      // concorrência limitada ao que o esqueleto pediu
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
    const s = await subirServidor({ robo: "zzzzzzzzzzzzzzzzzzzz" });
    try {
      const r = rodada(await coletar(s.base));
      assertEquals(r.nLojas, 300);
      assertEquals(r.veredito, "verde");
      assertEquals(r.alarmes, []);
      // 300 lojas x 0,02 GB x 14 dias = 84 GB no ciclo: abaixo da cota, extra zero
      assertEquals(r.extra.totalUsd, 0);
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
      robo: "zzzzzzzzzzzzzzzzzzzz",
      falhas: { [COM_429]: "logs:saida", [COM_401]: "addons" },
    });
    try {
      const coleta = await coletar(s.base);
      assertEquals(coleta.falhas.length, 2);
      const r = rodada(coleta);
      assertEquals(r.veredito, "vermelho");
      const cego = r.alarmes.find((a) => a.regra === "cego");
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
      const m = mensagem.formatarResultado(r);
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
    const s = await subirServidor({ falhas: { [COM_429]: "logs:saida" } });
    try {
      const coleta = await coletar(s.base);
      const r = rodada(coleta);
      const m = mensagem.formatarResultado(r);
      for (const texto of [
        JSON.stringify(r),
        m.titulo,
        m.resumo,
        m.corpoDaIssue ?? "",
        JSON.stringify(coleta.falhas),
      ]) {
        assertNotMatch(texto, /token-de-teste/);
      }
      // o nome da loja do servidor também não passou da leitura
      for (const texto of [JSON.stringify(r), m.resumo, m.corpoDaIssue ?? ""]) {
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
