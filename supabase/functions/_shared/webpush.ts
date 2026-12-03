// @ts-nocheck
/**
 * Web Push compartilhado entre as edge functions.
 *
 * POR QUE ESTE ARQUIVO EXISTE (PEDIDO-020, #89)
 *
 * Todo o miolo aqui nasceu dentro da `send-push/index.ts`, na reescrita da
 * PUSH-010 (#80). Quando a `notify-new-order` passou a precisar do mesmo
 * carregamento de VAPID, do mesmo envio em lote e da mesma classificação de
 * falha, havia duas saídas:
 *
 *   1. Importar de `../send-push/index.ts`. Não dá: aquele módulo chama
 *      `serve()` no topo (guardado só contra o runner de teste), então importar
 *      levantaria um segundo servidor HTTP dentro da outra função.
 *   2. Copiar as ~150 linhas. É como este repositório chegou a ter a regra de
 *      frete grátis escrita em SETE lugares (FRETE-020, #53) — e cripto
 *      duplicada é a pior versão desse problema, porque as duas cópias divergem
 *      em silêncio e a que estiver errada só falha em produção.
 *
 * Então o código saiu de lá e veio para cá. A `send-push` reexporta o que os
 * testes dela já importavam, e por isso `index_test.ts` continua valendo sem
 * uma linha alterada — era essa a condição para mexer num arquivo que funciona.
 */
import * as webpush from "jsr:@negrel/webpush@0.3.0";
import { endpointDePushPermitido } from "./endpoint-de-push.ts";

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

/**
 * O projeto está migrando das chaves legadas (anon/service_role, formato JWT) para
 * as novas (publishable/secret). Durante a migração as duas coexistem: lê a nova e
 * cai pra legada. Assim a função funciona antes E depois de as legadas serem
 * desligadas no painel — o que evita janela de indisponibilidade (INFRA-260, #126).
 */
export function readKey(newVar: string, legacyVar: string): string {
  try {
    const parsed = JSON.parse(Deno.env.get(newVar) ?? "{}");
    if (parsed?.default) return parsed.default;
  } catch {
    // variável ausente ou JSON inválido — segue pro fallback
  }
  return Deno.env.get(legacyVar) ?? "";
}

// ---------------------------------------------------------------------------
// base64url
// ---------------------------------------------------------------------------

export function base64UrlParaBytes(texto: string): Uint8Array {
  const limpo = texto.trim().replace(/-/g, "+").replace(/_/g, "/");
  const comPadding = limpo + "=".repeat((4 - (limpo.length % 4)) % 4);
  // `Uint8Array.from` com mapeador em vez de `bytes[i] = ...`: indexar com
  // variável dispara security/detect-object-injection, e a catraca de lint
  // conta warning novo como dívida nova.
  return Uint8Array.from(atob(comPadding), (c) => c.charCodeAt(0));
}

export function bytesParaBase64Url(bytes: Uint8Array): string {
  let binario = "";
  for (const b of bytes) binario += String.fromCharCode(b);
  return btoa(binario)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

// ---------------------------------------------------------------------------
// Chaves VAPID
// ---------------------------------------------------------------------------

/**
 * Converte o par VAPID em base64url cru para o JWK que `importVapidKeys` quer.
 *
 * A chave pública é o ponto P-256 sem compressão: 65 bytes, o primeiro 0x04,
 * depois X e Y de 32 bytes cada. A privada é o escalar `d`, 32 bytes. É o
 * formato que o `web-push generate-vapid-keys` cospe e o mesmo que o front usa
 * em `usePushNotifications.ts` como applicationServerKey — se os dois lados não
 * casarem, o navegador aceita a inscrição e o push service devolve 403.
 *
 * Medido em 05/08/2026 (PUSH-030, #38): o ambiente de produção está no formato
 * base64url cru, 87 caracteres, e a pública bate com a `VITE_VAPID_PUBLIC_KEY`
 * do front — conferido por digest, sem expor valor.
 */
export function jwkDoParVapidCru(
  publicaBase64Url: string,
  privadaBase64Url: string,
) {
  const publica = base64UrlParaBytes(publicaBase64Url);
  if (publica.length !== 65 || publica[0] !== 0x04) {
    throw new Error(
      `VAPID_PUBLIC_KEY não é um ponto P-256 sem compressão: esperava 65 bytes começando em 0x04, veio ${publica.length} byte(s) começando em 0x${(publica[0] ?? 0).toString(16)}.`,
    );
  }
  const privada = base64UrlParaBytes(privadaBase64Url);
  if (privada.length !== 32) {
    throw new Error(
      `VAPID_PRIVATE_KEY não é um escalar P-256: esperava 32 bytes, veio ${privada.length}.`,
    );
  }
  const x = bytesParaBase64Url(publica.slice(1, 33));
  const y = bytesParaBase64Url(publica.slice(33, 65));
  return {
    publicKey: { kty: "EC", crv: "P-256", x, y },
    privateKey: { kty: "EC", crv: "P-256", x, y, d: bytesParaBase64Url(privada) },
  };
}

const pareceJson = (texto: string) => texto.trim().startsWith("{");

/**
 * Aceita os dois formatos possíveis: JWK serializado (saída de `exportVapidKeys`)
 * ou base64url cru (saída do `web-push`). Formato misto é recusado com o nome da
 * variável, em vez de falhar depois com erro de curva.
 */
export async function carregarChavesVapid(
  publicaTexto: string | undefined,
  privadaTexto: string | undefined,
): Promise<CryptoKeyPair> {
  const faltando = [
    publicaTexto ? null : "VAPID_PUBLIC_KEY",
    privadaTexto ? null : "VAPID_PRIVATE_KEY",
  ].filter(Boolean);
  if (faltando.length > 0) {
    throw new Error(
      `Chave VAPID ausente no ambiente da função: ${faltando.join(" e ")}. Sem ela nenhum push sai.`,
    );
  }

  const publicaEhJson = pareceJson(publicaTexto);
  const privadaEhJson = pareceJson(privadaTexto);
  if (publicaEhJson !== privadaEhJson) {
    throw new Error(
      `VAPID_PUBLIC_KEY e VAPID_PRIVATE_KEY estão em formatos diferentes (${publicaEhJson ? "JWK" : "base64url"} e ${privadaEhJson ? "JWK" : "base64url"}). As duas precisam ser do mesmo par.`,
    );
  }

  const exportadas = publicaEhJson
    ? { publicKey: JSON.parse(publicaTexto), privateKey: JSON.parse(privadaTexto) }
    : jwkDoParVapidCru(publicaTexto, privadaTexto);

  return await webpush.importVapidKeys(exportadas, { extractable: false });
}

// ---------------------------------------------------------------------------
// Resultado de envio
// ---------------------------------------------------------------------------

/**
 * O endpoint de push é uma URL com token de dispositivo. Para os logs que
 * identificam um aparelho sem publicar a URL inteira, usamos origem + os 8
 * últimos caracteres. O resumo HTTP não expõe nem essa versão encurtada.
 */
export function endpointResumido(endpoint: string): string {
  try {
    const url = new URL(endpoint);
    const token = url.pathname.split("/").filter(Boolean).pop() ?? "";
    return `${url.origin}/…${token.slice(-8)}`;
  } catch {
    return "(endpoint inválido)";
  }
}

function substituirFormas(
  texto: string,
  formas: string[],
  substituto: string,
): string {
  if (!texto || formas.length === 0) return texto;
  const [forma, ...restantes] = formas;
  return texto
    .split(forma)
    .map((trecho) => substituirFormas(trecho, restantes, substituto))
    .join(substituto);
}

/**
 * Substitui qualquer ocorrência do endpoint de push (tanto a forma literal
 * quanto a forma canônica produzida por `new URL`/`fetch`: host minúsculo,
 * sem porta padrão `:443`, sem espaços nas pontas, `..` resolvido, sem `#hash`
 * e forma decodificada de `%XX`) pelo formato encurtado, evitando que mensagens
 * de rede ou `statusText` do provedor publiquem o token inteiro no log.
 */
export function sanitizarEndpointNoTexto(
  texto: string,
  endpoint: string,
): string {
  const valor = String(texto ?? "");
  if (!valor || typeof endpoint !== "string" || !endpoint) return valor;
  const limpo = endpoint.trim();
  if (!limpo) return valor;
  const resumido = endpointResumido(endpoint);
  const candidatos = new Set<string>([limpo]);
  try {
    const url = new URL(endpoint);
    candidatos.add(url.href);
    if (url.hash) candidatos.add(url.href.slice(0, -url.hash.length));
    if (url.pathname !== "/") {
      candidatos.add(`${url.origin}${url.pathname}`);
    } else if (!url.search && !url.hash) {
      candidatos.add(url.origin);
    }
    for (const candidata of [url.href, limpo]) {
      try {
        const decodificada = decodeURIComponent(candidata);
        if (decodificada) candidatos.add(decodificada);
      } catch {
        // percent-encoding incompleto: segue com as demais formas
      }
    }
  } catch {
    // endpoint não parseável como URL: substitui apenas a forma literal
  }
  const formas = [...candidatos].sort((a, b) => b.length - a.length);
  return substituirFormas(valor, formas, resumido);
}

// Frase fixa que o painel reconhece como envio sem confirmação, não recusa.
const MOTIVO_ENVIO_SEM_CONFIRMACAO =
  "Sem resposta do serviço de push dentro do prazo; o aviso pode ter chegado ao aparelho mesmo assim";

class TempoDePushEsgotado extends Error {
  constructor() {
    super(MOTIVO_ENVIO_SEM_CONFIRMACAO);
  }
}

// O instanceof sozinho não basta: duas cópias da biblioteca podem ter
// construtores diferentes. Nesse caso, reconhecemos a resposta pelo formato.
function respostaDoErroDePush(erro: unknown): Response | undefined {
  return erro instanceof webpush.PushMessageError
    ? erro.response
    : (erro as { response?: Response })?.response;
}

/** Traduz a falha em categoria pública, código HTTP e estado da inscrição. */
export function classificarFalha(erro: unknown) {
  const status = respostaDoErroDePush(erro)?.status;
  if (
    typeof status === "number" && Number.isInteger(status) &&
    status >= 100 && status <= 599
  ) {
    const inscricaoMorta = status === 404 || status === 410;
    return {
      status,
      motivo: inscricaoMorta
        ? `O aparelho não aceita mais notificações (HTTP ${status}).`
        : `O serviço de notificação recusou o envio (HTTP ${status}).`,
      inscricaoMorta,
    };
  }

  return {
    status: null,
    motivo: erro instanceof TempoDePushEsgotado
      ? MOTIVO_ENVIO_SEM_CONFIRMACAO
      : "Falha ao enviar.",
    inscricaoMorta: false,
  };
}

/**
 * Achado R5 (2ª revisão de risco, 26/09/2026): o aviso de push ao admin
 * (cartão órfão, estorno suspeito, cobrança divergente) era `await`ado
 * inline, sem teto — um push service lento (ou os VAPID/Deno.env carregando
 * de novo a cada chamada) prendia a RESPOSTA HTTP do webhook/criar-pagamento
 * pelo tempo que o envio levasse, sem limite. `comTempoLimite` corre a
 * promessa contra um `setTimeout`: quem chama nunca espera mais que `ms`,
 * mesmo que o push ainda esteja em voo (ele termina sozinho, e os erros que
 * `disparoPushReal`/`alertarAdmin*Real` já engolem em `try/catch` continuam
 * engolidos — isto só limita o TEMPO de espera, não muda o que acontece
 * depois). Em teste, o stub de `enviarPush`/`alertarAdmin*` resolve quase
 * instantaneamente — bem abaixo do teto — então a suíte continua observando
 * o efeito synchronously depois do `await handler(...)`.
 */
export async function comTempoLimite<T>(
  promessa: Promise<T>,
  ms: number,
): Promise<T | undefined> {
  // Achado N2 (3ª revisão de risco, 26/09/2026), duas pontas:
  //
  // 1. O `setTimeout` nunca era limpo — quando a PROMESSA vencia a corrida
  //    (o caso comum: o stub de teste resolve quase instantaneamente), o
  //    temporizador continuava agendado até `ms` se esgotar sozinho. Sem
  //    efeito visível no teste (a suíte já observa o resultado antes disso),
  //    mas é um handle solto por chamada — em produção, sob volume, sobra
  //    memória à toa. `clearTimeout` no `finally` fecha as duas pernas da
  //    corrida.
  // 2. Passado o teto, a promessa pode continuar em voo — e ela é o ÚNICO
  //    aviso humano do cartão órfão/sentinela/estorno órfão. Se o Edge
  //    Runtime encerrar o isolado assim que a RESPOSTA HTTP sai (antes de a
  //    promessa terminar), o push morre no meio. `EdgeRuntime.waitUntil`
  //    (Supabase Edge Runtime/Deno Deploy) avisa o runtime para manter o
  //    isolado vivo até a promessa assentar, mesmo depois da resposta —
  //    FEATURE-DETECTADO (`typeof`, sem `declare global`) porque nem todo
  //    ambiente Deno o expõe: o runner de teste (`deno test`) não tem
  //    `EdgeRuntime` nenhum, e assumir que existe quebraria a suíte inteira
  //    fora do Edge Runtime de verdade. Sem ele disponível, o limite
  //    documentado continua valendo: a promessa que perder a corrida pode
  //    morrer com o isolado, e não há como evitar isso sem essa API.
  const edgeRuntime = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } })
    .EdgeRuntime;
  if (typeof edgeRuntime?.waitUntil === "function") {
    edgeRuntime.waitUntil(promessa.catch(() => undefined));
  }
  let temporizador: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promessa,
      new Promise<undefined>((resolve) => {
        temporizador = setTimeout(() => resolve(undefined), ms);
      }),
    ]);
  } finally {
    clearTimeout(temporizador);
  }
}

/**
 * Menor (4ª revisão de risco, 26/09/2026, achado em `criar-pagamento/
 * index.ts` — a gravação do sentinela, Achado S5(b)): quando o Edge Runtime
 * sabe manter o isolado vivo sozinho (`EdgeRuntime.waitUntil`, MESMA
 * detecção de `comTempoLimite`, acima), quem chama nem precisa correr a
 * promessa contra um teto — ela segue em segundo plano de qualquer jeito, e
 * o CLIENTE (o navegador do outro lado desta requisição HTTP) não ganha nada
 * esperando os até `msSemWaitUntil` que `comTempoLimite` existe para
 * impor. Só faz sentido para um chamador com um CLIENTE de verdade esperando
 * a resposta — os outros chamadores de `comTempoLimite` (webhook, que
 * responde ao MP, não a um navegador; reconciliação, que não responde a
 * ninguém) continuam com o teto de espera de sempre, sem mudança.
 *
 * Sem `EdgeRuntime.waitUntil` (o runner de teste, que também é onde a suíte
 * observa o efeito da promessa SYNCHRONOUSLY logo após o `await
 * handler(...)`), cai em `comTempoLimite` — byte a byte o comportamento de
 * antes.
 */
export function dispararSemEsperarCliente<T>(
  promessa: Promise<T>,
  msSemWaitUntil: number,
): Promise<T | undefined> {
  const edgeRuntime = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } })
    .EdgeRuntime;
  if (typeof edgeRuntime?.waitUntil === "function") {
    edgeRuntime.waitUntil(promessa.catch(() => undefined));
    return Promise.resolve(undefined);
  }
  return comTempoLimite(promessa, msSemWaitUntil);
}

/**
 * Agrupa as falhas por motivo. Uma lista de 200 linhas repetindo
 * "O serviço de notificação recusou o envio (HTTP 401)." não ajuda ninguém;
 * "401 em 200 dispositivos"
 * ajuda, e cabe no toast.
 */
export function resumir(itens: any[]) {
  const grupos = new Map<string, any>();
  for (const item of itens) {
    if (item.ok) continue;
    const chave = `${item.status ?? "-"}|${item.motivo}`;
    const grupo = grupos.get(chave) ?? {
      motivo: item.motivo,
      status: item.status ?? null,
      quantidade: 0,
      exemplo: "(endereço omitido)",
    };
    grupo.quantidade += 1;
    grupos.set(chave, grupo);
  }

  const falhas = [...grupos.values()].sort(
    (a, b) => b.quantidade - a.quantidade || a.motivo.localeCompare(b.motivo),
  );

  return {
    total: itens.length,
    enviados: itens.filter((i) => i.ok).length,
    falharam: itens.filter((i) => !i.ok).length,
    removidas: itens.filter((i) => i.removida).length,
    falhas,
  };
}

/**
 * URGÊNCIA E VALIDADE DO PUSH (RFC 8030, cabeçalhos `Urgency` e `TTL`).
 *
 * `pushTextMessage(mensagem, {})` — o que `enviarParaInscritos` sempre fez —
 * deixa a biblioteca (`@negrel/webpush@0.3.0`, `subscriber.ts`) assumir
 * `Urgency: normal` e `TTL: 2419200` (28 dias). Num Android em economia de
 * bateria (Doze), aviso `normal` pode esperar o aparelho "acordar" — o
 * lojista via o "Pedido novo" horas depois. `high` (valor definido no RFC
 * 8030 §5.3) pede ao serviço de push que entregue sem esperar.
 *
 * `OPCOES_DE_AVISO_AO_LOJISTA` vale para TODO aviso ao lojista — pedido novo,
 * pedido pago, cancelamento, contestação, cobrança de cartão duplicada,
 * estorno sem registro, devolução para conferir, cartão órfão. Só a urgência
 * sobe; o TTL fica no padrão da biblioteca (28 dias), de propósito: vários
 * desses avisos são o ÚNICO sinal do caso (cartão duplicado, estorno sem
 * registro, devolução, contestação e cartão órfão não existem no painel de
 * pedidos, só no console/no extrato do Mercado Pago), e `avisarAdminUmaVez`
 * dá o aviso por entregue assim que o push service responde 201. Um TTL curto
 * faria um aparelho desligado perder esse sinal para sempre, em troca de
 * evitar um "Pedido novo" velho — o defeito aqui era ATRASO, e a urgência o
 * resolve.
 *
 * A campanha para clientes (`send-push`) não passa nada: continua `normal` /
 * 28 dias, como sempre.
 */
export const OPCOES_DE_AVISO_AO_LOJISTA = {
  urgency: webpush.Urgency.High,
} as const;

// A corrida limita a espera mesmo se a promessa nunca assentar, e limpa o
// timer quando a operação termina. Ela não cancela o envio que já começou.
// Uma resposta tardia não altera a contagem nem dispara limpeza de inscrição.
// O resultado é INDETERMINADO, não recusa: o texto do motivo diz isso ao
// lojista, que não deve reenviar a campanha inteira por causa disso.
async function esperarComLimite<T>(
  operacao: () => PromiseLike<T>,
  ms: number,
): Promise<T> {
  const erro = new TempoDePushEsgotado();
  if (ms <= 0) throw erro;
  let temporizador: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operacao(),
      new Promise<never>((_, reject) => {
        temporizador = setTimeout(() => reject(erro), ms);
      }),
    ]);
  } finally {
    clearTimeout(temporizador);
  }
}

/**
 * Motivo (e texto que o admin vê no resumo) de uma inscrição cujo endereço de
 * push foi recusado ANTES de qualquer requisição. Não é "inscrição morta": a
 * linha não é apagada, só contada como falha.
 */
export const MOTIVO_ENDPOINT_INVALIDO =
  "endpoint_invalido: o endereço do aparelho não é de um serviço de push público (https)";

/**
 * Envia em lotes de 100 e devolve UM item por inscrição, na ordem de entrada.
 *
 * `aoDetectarMorta` é injetado para o teste conseguir observar a remoção sem
 * banco. Em produção é o DELETE em push_subscriptions.
 *
 * Inscrição cujo `endpoint` não passa em `endpointDePushPermitido` (http,
 * IP literal, host interno, porta fora da padrão, credencial na URL) vira item
 * `ok: false` com `MOTIVO_ENDPOINT_INVALIDO`, SEM `subscribe`/`fetch` e SEM
 * remoção da linha.
 *
 * `opcoesDeEnvio` ({ urgency, ttl, topic }) vai direto para `pushTextMessage`.
 * Ausente, o envio é byte a byte o de antes (`{}`: urgência normal, TTL de 28
 * dias) — é o caso da campanha para clientes. Ver `OPCOES_DE_AVISO_AO_LOJISTA`.
 *
 * Cada envio/remoção espera no máximo `tempoLimitePorEnvioMs`. A campanha
 * passa também `prazoFinalMs`, que limita toda a espera do lote ao orçamento
 * restante, inclusive a limpeza em série depois do envio.
 */
export async function enviarParaInscritos({
  servidor,
  inscricoes,
  mensagem,
  aoDetectarMorta,
  tamanhoDoLote = 100,
  rotulo = "push",
  opcoesDeEnvio = {},
  tempoLimitePorEnvioMs = 10_000,
  prazoFinalMs = Infinity,
  logsSemDetalhes = false,
}: any) {
  const itens: any[] = [];
  const tempoRestante = () =>
    Math.min(tempoLimitePorEnvioMs, prazoFinalMs - Date.now());

  for (let i = 0; i < inscricoes.length; i += tamanhoDoLote) {
    const lote = inscricoes.slice(i, i + tamanhoDoLote);

    // Cada tarefa devolve o PAR (inscrição, erro) em vez de rejeitar. Fica
    // equivalente ao Promise.allSettled sem precisar reparear por índice
    // depois — e casar `resultados[j]` com `lote[j]` é justamente onde um
    // envio começa a ser contado no dispositivo errado.
    const respostas = await Promise.all(
      lote.map(async (sub: any) => {
        // Trava de SSRF: o endereço vem do navegador de quem se inscreveu, e a
        // biblioteca faz `fetch` direto nele. Recusa ANTES de `subscribe`, sem
        // rede e sem derrubar o lote; a linha fica no banco (não é "morta").
        if (!endpointDePushPermitido(sub.endpoint)) {
          return { sub, erro: null, recusado: true };
        }
        try {
          await esperarComLimite(
            () => servidor
              .subscribe({
                endpoint: sub.endpoint,
                keys: { p256dh: sub.p256dh, auth: sub.auth },
              })
              .pushTextMessage(mensagem, opcoesDeEnvio),
            tempoRestante(),
          );
          return { sub, erro: null };
        } catch (erro) {
          return { sub, erro };
        }
      }),
    );

    // A remoção da inscrição morta acontece aqui fora, em série: são DELETEs no
    // banco, e disparar 100 de uma vez no meio do envio não ajuda ninguém.
    for (const { sub, erro, recusado } of respostas) {
      if (recusado) {
        itens.push({
          endpoint: sub.endpoint,
          ok: false,
          motivo: MOTIVO_ENDPOINT_INVALIDO,
          status: null,
          removida: false,
        });
        continue;
      }
      if (!erro) {
        itens.push({ endpoint: sub.endpoint, ok: true });
        continue;
      }

      const { motivo, status, inscricaoMorta } = classificarFalha(erro);
      const mensagem = `${rotulo}: falha ao enviar push`;
      if (logsSemDetalhes) console.error(mensagem);
      else {
        const resposta = respostaDoErroDePush(erro);
        console.error(mensagem, {
          endpoint: endpointResumido(sub.endpoint),
          status,
          statusText: sanitizarEndpointNoTexto(
            resposta?.statusText ?? "",
            sub.endpoint,
          ),
          nome: erro instanceof Error
            ? sanitizarEndpointNoTexto(erro.name, sub.endpoint)
            : typeof erro,
          detalhe: !resposta && erro instanceof Error
            ? sanitizarEndpointNoTexto(erro.message, sub.endpoint)
            : "",
        });
      }
      let removida = false;
      if (inscricaoMorta && aoDetectarMorta) {
        try {
          const resultado = await esperarComLimite<{ error?: unknown } | void>(
            () => aoDetectarMorta(sub.endpoint),
            tempoRestante(),
          );
          // PostgREST resolve com { error } mesmo quando o DELETE falha.
          // Callbacks antigos de teste que retornam void continuam válidos.
          if (resultado && resultado.error != null) throw resultado.error;
          removida = true;
        } catch (erroDaRemocao) {
          const mensagem = `${rotulo}: falhou ao remover inscrição morta`;
          if (logsSemDetalhes) console.error(mensagem);
          else console.error(mensagem, endpointResumido(sub.endpoint), erroDaRemocao);
        }
      }
      itens.push({
        endpoint: sub.endpoint,
        ok: false,
        motivo,
        status,
        removida,
      });
    }
  }

  return itens;
}
