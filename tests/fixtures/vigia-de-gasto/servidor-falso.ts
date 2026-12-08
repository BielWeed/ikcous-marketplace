// @ts-nocheck
/* eslint-disable security/detect-object-injection -- dublê de teste: as chaves vêm de constantes e de refs montados neste arquivo, nunca de entrada externa. */
/**
 * O SERVIDOR FALSO do vigia de gasto do Supabase (02/12/2026): `node:http` local,
 * porta escolhida pelo sistema, só em 127.0.0.1, que responde no formato da
 * OpenAPI de gestão (lista de projetos paginada, logs em SQL, adicionais). É
 * compartilhado pelos testes do vigia (esqueleto das peças puras, coleta, rodada
 * inteira). Nenhuma rede de verdade, nenhum token de verdade, nenhuma loja.
 *
 * O servidor ANOTA cada pedido (`pedidos`: endpoint, ref, dia) para o teste
 * provar o que a coleta pediu: no máximo 1 pedido por endpoint, projeto e dia, e
 * janelas de logs de no máximo 24 h.
 *
 * Endpoints (a chave de `falhas` e de `corpoTorto` é o nome do endpoint):
 *   "projetos", "logs:saida", "logs:funcoes", "addons"
 */
import { createServer } from "node:http";

export const GB = 1e9;
export const SLUG = "abcdefghijorgcentral";
// O token é montado em tempo de execução e não tem o formato de um token real.
export const TOKEN_FALSO = `token-de-teste-${"x9".repeat(10)}`;
// A chave da cifra de teste: 32 bytes em base64, montada em tempo de execução.
export const CHAVE_FALSA = btoa("k".repeat(32));

/** Refs inventados de 20 letras: 17 "a" e 3 letras que contam de 0 a 17575. */
const letra = (n) => String.fromCharCode(97 + n);
export const refDe = (i) =>
  `${"a".repeat(17)}${letra(Math.floor(i / 676) % 26)}${letra(Math.floor(i / 26) % 26)}${letra(i % 26)}`;
export const refs = (n) => Array.from({ length: n }, (_, i) => refDe(i));

/** Qual endpoint a URL pede (o SQL dos logs diz se é saída ou funções). */
function endpointDe(url) {
  const resto = url.pathname.replace(/^\/v1\/projects\/[a-z]{20}\//, "");
  if (resto.startsWith("billing/addons")) return "addons";
  if (resto.startsWith("analytics/endpoints/logs")) {
    const sql = url.searchParams.get("sql") ?? "";
    return sql.includes("function_edge_logs") ? "logs:funcoes" : "logs:saida";
  }
  return "desconhecido";
}

/**
 * Sobe o servidor falso.
 * @param opcoes
 *  - `refs`: os projetos da org (padrão: 3);
 *  - `robo`: ref que puxa 40 GB por dia (os outros, 0,02 GB);
 *  - `falhas`: `{ [ref]: { endpoint, status, dia?, vezes?, cabecalhos? } }`: essa
 *    loja responde esse status nesse endpoint (só no `dia`, se informado; só nas
 *    primeiras `vezes`, se informado; com os `cabecalhos`, para o 429). Para a
 *    lista de projetos use a chave `"*"` com `endpoint: "projetos"`;
 *  - `corpoTorto`: `{ [ref]: endpoint }`: responde 200 com um corpo que não é JSON;
 *  - `redirecionar`: `{ [ref]: endpoint }`: responde 302 para outro lugar;
 *  - `lento`: `{ [ref]: endpoint }`: nunca responde (a coleta tem de desistir);
 *  - `ecoar`: devolve o cabeçalho de autorização no corpo dos erros (prova que a
 *    coleta nunca copia corpo de resposta para as saídas);
 *  - `semBytes`: as linhas de saída vêm sem o campo `bytes`;
 *  - `limitePagina`: o servidor devolve no máximo isto por página;
 *  - `gbDoDia`: `(ref, dia) => GB` no lugar do padrão (robô/calmo);
 *  - `semLog`: `(dia) => boolean`: nesse dia nenhuma loja tem linha de log (o que
 *    se vê quando a retenção já apagou o dia, se a API responder vazio);
 *  - `recusar`: `(dia) => status | undefined`: as consultas de logs desse dia são
 *    recusadas (a outra forma possível de um dia fora da retenção).
 */
export async function subirServidor(opcoes = {}) {
  const lista = opcoes.refs ?? refs(3);
  const robo = opcoes.robo ?? null;
  const falhas = opcoes.falhas ?? {};
  const corpoTorto = opcoes.corpoTorto ?? {};
  const redirecionar = opcoes.redirecionar ?? {};
  const lento = opcoes.lento ?? {};
  const pedidos = []; // { endpoint, ref, dia }
  const janelas = []; // duração em horas de cada janela de logs
  const cabecalhos = []; // authorization de cada pedido
  let simultaneos = 0;
  let maxSimultaneos = 0;
  const usadas = new Map(); // falha com `vezes`: quantas já foram respondidas
  const aindaFalha = (f) => {
    const n = (usadas.get(f) ?? 0) + 1;
    usadas.set(f, n);
    return f.vezes === undefined || n <= f.vezes;
  };
  const servidor = createServer((req, res) => {
    simultaneos += 1;
    maxSimultaneos = Math.max(maxSimultaneos, simultaneos);
    cabecalhos.push(req.headers.authorization ?? null);
    const url = new URL(req.url, "http://127.0.0.1");
    const responder = (status, corpo, extra = {}) => {
      // um pequeno atraso, para a concorrência existir de verdade
      setTimeout(() => {
        simultaneos -= 1;
        res.writeHead(status, {
          "content-type": "application/json",
          connection: "close",
          ...extra,
        });
        res.end(typeof corpo === "string" ? corpo : JSON.stringify(corpo));
      }, 2);
    };
    if (req.headers.authorization !== `Bearer ${TOKEN_FALSO}`) {
      return responder(401, { message: "sem autorização" });
    }
    const orgs = url.pathname.match(/^\/v1\/organizations\/([^/]+)\/projects$/);
    if (orgs) {
      pedidos.push({ endpoint: "projetos", ref: null, dia: null });
      const f = falhas["*"];
      if (f && f.endpoint === "projetos" && aindaFalha(f)) {
        return responder(f.status, { message: "recusado" }, f.cabecalhos);
      }
      const pedido = Number(url.searchParams.get("limit"));
      const limit = Math.min(pedido, opcoes.limitePagina ?? pedido);
      const offset = Number(url.searchParams.get("offset"));
      return responder(200, {
        projects: lista.slice(offset, offset + limit).map((ref) => ({
          ref,
          name: `loja-ficticia-${ref.slice(17)}`,
          status: "ACTIVE_HEALTHY",
          databases: [{ type: "PRIMARY", disk_volume_size_gb: 8 }],
        })),
        pagination: { count: lista.length, limit, offset },
      });
    }
    const projeto = url.pathname.match(/^\/v1\/projects\/([a-z]{20})\/(.+)$/);
    if (!projeto) return responder(404, { message: "não existe" });
    const ref = projeto[1];
    const endpoint = endpointDe(url);
    const inicio = url.searchParams.get("iso_timestamp_start");
    const dia = inicio ? inicio.slice(0, 10) : null;
    pedidos.push({ endpoint, ref, dia });
    const f = falhas[ref];
    if (
      f &&
      f.endpoint === endpoint &&
      (!f.dia || f.dia === dia) &&
      aindaFalha(f)
    ) {
      return responder(
        f.status,
        { message: opcoes.ecoar ? req.headers.authorization : "recusado" },
        f.cabecalhos,
      );
    }
    if (lento[ref] === endpoint) return;
    if (redirecionar[ref] === endpoint) {
      return responder(302, "", { location: "http://127.0.0.1:1/outro" });
    }
    if (corpoTorto[ref] === endpoint) return responder(200, "<html>nao</html>");
    if (endpoint === "addons") {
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
    }
    const ini = Date.parse(inicio);
    const fim = Date.parse(url.searchParams.get("iso_timestamp_end"));
    janelas.push((fim - ini) / 3_600_000);
    if (fim - ini > 24 * 3_600_000) {
      return responder(400, {
        result: [],
        error: { code: 400, message: "janela maior que 24 horas" },
      });
    }
    const recusa = opcoes.recusar?.(dia);
    if (recusa) return responder(recusa, { message: "recusado" });
    const vazio = opcoes.semLog?.(dia) === true;
    if (endpoint === "logs:funcoes") {
      return responder(200, { result: [{ chamadas: vazio ? "0" : "10" }] });
    }
    if (vazio) return responder(200, { result: [] });
    const gb = opcoes.gbDoDia
      ? opcoes.gbDoDia(ref, dia)
      : ref === robo
        ? 40
        : 0.02;
    const linha = (rotulo, parte, pedidosDaLinha) => ({
      cf_cache_status: rotulo,
      ...(opcoes.semBytes
        ? {}
        : { bytes: String(Math.round(gb * GB * parte)) }),
      pedidos: pedidosDaLinha,
    });
    return responder(200, {
      result: [linha("MISS", 0.9, "500"), linha("HIT", 0.1, "100")],
    });
  });
  await new Promise((ok) => servidor.listen(0, "127.0.0.1", ok));
  const { port } = servidor.address();
  return {
    base: `http://127.0.0.1:${port}`,
    pedidos,
    janelas,
    cabecalhos,
    maxSimultaneos: () => maxSimultaneos,
    fechar: () =>
      new Promise((ok) => {
        servidor.close(ok);
        servidor.closeAllConnections?.();
      }),
  };
}
