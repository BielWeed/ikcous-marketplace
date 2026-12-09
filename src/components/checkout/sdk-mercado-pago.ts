const SDK_URL = "https://sdk.mercadopago.com/js/v2";

type TagEmVoo = {
  readonly tag: HTMLScriptElement;
  readonly limparListeners: () => void;
};

export type OpcoesCarregarSdkMercadoPago = {
  /**
   * Prazo opcional (em ms) para o `<script>` disparar `load`. Quando informado
   * e vencido sem `load`, libera `promessaSdk` para a próxima tentativa
   * remover a tag travada e injetar uma nova `<script>` — mas mantém a tag
   * antiga no DOM até a nova tentativa, para que um `load` tardio antes do
   * clique em "Tentar de novo" conclua o carregamento sem duplicar a tag.
   *
   * Omitido (ou não positivo/finito): nenhum timer é armado.
   */
  readonly prazoMs?: number;
};

let promessaSdk: Promise<void> | null = null;
let sdkCarregado = false;
let tagEmVoo: TagEmVoo | null = null;
let tagExpirada: TagEmVoo | null = null;

function obterPromessaDeCarregamento(): Promise<void> {
  if (sdkCarregado) {
    if (!promessaSdk) promessaSdk = Promise.resolve();
    return promessaSdk;
  }
  if (promessaSdk) return promessaSdk;

  if (tagExpirada) {
    // A tentativa anterior estourou o prazo sem `load` nem `error`: desliga os
    // listeners antigos (evita que um `error` tardio derrube a nova tentativa)
    // e remove a tag travada antes de injetar outra `<script>` limpa.
    tagExpirada.limparListeners();
    tagExpirada.tag.remove();
    tagExpirada = null;
  }

  const existente = document.querySelector<HTMLScriptElement>(
    "script[data-mp-sdk]",
  );
  const tag = existente ?? document.createElement("script");

  if (!existente) {
    tag.src = SDK_URL;
    tag.async = true;
    tag.dataset.mpSdk = "1";
  }

  let limparListeners = () => {};
  const tentativa = new Promise<void>((resolve, reject) => {
    const aoCarregar = () => {
      // `load` não prova que o SDK chegou: Wi-Fi de portal cativo ou bloqueador
      // de anúncio respondem 200 vazio (ou uma página de login) e o `<script>`
      // dispara `load` do mesmo jeito, sem `MercadoPago`. Marcar isso como
      // carregado trava o "Tentar de novo" para sempre — vira falha, igual ao
      // `error`, para a próxima tentativa baixar o SDK de verdade.
      if (
        typeof (globalThis as { MercadoPago?: unknown }).MercadoPago !==
        "function"
      ) {
        aoFalhar();
        return;
      }
      limparListeners();
      sdkCarregado = true;
      if (tagEmVoo?.tag === tag) tagEmVoo = null;
      if (tagExpirada?.tag === tag) tagExpirada = null;
      promessaSdk = tentativa;
      resolve();
    };

    const aoFalhar = () => {
      // Zera para uma tentativa futura poder recomeçar — e REMOVE a tag morta.
      // Sem o remove(), a próxima chamada acha esta tag via querySelector, cai
      // no ramo `if (!existente)` e nunca reanexa `src`/listeners a um script
      // que já falhou: nem resolve, nem rejeita, a Promise nova fica pendurada
      // para sempre.
      limparListeners();
      if (promessaSdk === tentativa) promessaSdk = null;
      if (tagEmVoo?.tag === tag) tagEmVoo = null;
      if (tagExpirada?.tag === tag) tagExpirada = null;
      tag.remove();
      reject(new Error("Não foi possível carregar o pagamento."));
    };

    limparListeners = () => {
      tag.removeEventListener("load", aoCarregar);
      tag.removeEventListener("error", aoFalhar);
    };

    tag.addEventListener("load", aoCarregar, { once: true });
    tag.addEventListener("error", aoFalhar, { once: true });
  });

  promessaSdk = tentativa;
  tagEmVoo = { tag, limparListeners };

  if (!existente) document.head.appendChild(tag);

  return tentativa;
}

/**
 * Carrega o SDK do Mercado Pago uma vez por sessão.
 *
 * O `promessaSdk` em módulo evita a corrida do StrictMode do React 18, que
 * monta o componente duas vezes em desenvolvimento: sem ele, duas tags de
 * script entram na página e o Brick tenta renderizar duas vezes no mesmo
 * container.
 *
 * O sinal interno `sdkCarregado` só vira `true` no evento `load` real de uma
 * `<script>` E com `globalThis.MercadoPago` já construtor: um `load` com
 * resposta vazia (portal cativo, bloqueador) conta como falha, remove a tag e
 * deixa a próxima chamada baixar de novo. A existência de `MercadoPago` sozinha
 * nunca basta (pode estar stubbado antes do evento): sem `load`, não resolve.
 *
 * Mora num módulo próprio (26/09/2026) porque o cartão
 * (`PagamentoComCartao.tsx`) é quem monta o Brick hoje, e o
 * `PagamentoOnline.tsx` importa o cartão — a função ficar lá fecharia um
 * ciclo de import entre os dois. `PagamentoOnline.tsx` reexporta.
 */
export function carregarSdkMercadoPago(
  opcoes?: OpcoesCarregarSdkMercadoPago,
): Promise<void> {
  const promessaBase = obterPromessaDeCarregamento();
  const prazoMs = opcoes?.prazoMs;

  if (
    sdkCarregado ||
    typeof prazoMs !== "number" ||
    !Number.isFinite(prazoMs) ||
    prazoMs <= 0
  ) {
    return promessaBase;
  }

  const tagDaTentativa = tagEmVoo;
  // Se o prazo vencer e a tag antiga disparar `error` depois, consome a
  // rejeição tardia em silêncio para não virar UnhandledPromiseRejection.
  promessaBase.catch(() => {});

  return new Promise<void>((resolve, reject) => {
    let concluida = false;
    const timer = setTimeout(() => {
      if (concluida) return;
      concluida = true;
      if (!sdkCarregado && promessaSdk === promessaBase) {
        promessaSdk = null;
        tagExpirada = tagDaTentativa;
        if (tagEmVoo === tagDaTentativa) tagEmVoo = null;
      }
      reject(
        Object.assign(new Error("Não foi possível carregar o pagamento."), {
          tempoLimite: true,
        }),
      );
    }, prazoMs);

    promessaBase.then(
      () => {
        if (concluida) return;
        concluida = true;
        clearTimeout(timer);
        resolve();
      },
      (err) => {
        if (concluida) return;
        concluida = true;
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}
