const JANELA_DO_TOQUE_DUPLO_MS = 400;

/**
 * Quem recebe as listas de escolha desenhadas (lista-da-loja.css).
 *
 * Só Chromium que NÃO seja WebView do Android: no navegador interno do
 * Instagram/Facebook o botão Voltar pode tirar a pessoa do pagamento com a
 * lista aberta, e o Safari não foi medido. Fora disso, sem a classe, nenhuma
 * regra do CSS vale e fica a lista nativa.
 *
 * "Chrome/" não aparece no Safari, no Firefox nem no Chrome do iPhone (CriOS).
 * "; wv)" e "Version/4.0" são as marcas do WebView.
 */
export function classeDaListaDaLoja(
  ua = navigator.userAgent,
): string | undefined {
  const chromium = /Chrome\/\d/.test(ua);
  const webView = /; wv\)|Version\/4\.0/.test(ua);
  return chromium && !webView ? "lista-da-loja" : undefined;
}

/**
 * O toque fora da lista aberta só a fecha: não aperta o que está embaixo (o
 * "Pagar com PIX", um produto). O CSS não dá conta: o `::backdrop` não segura o
 * toque. Vale também para o toque duplo numa opção, em que o segundo cai com a
 * lista já fechada, em cima do "Pagar". Devolve o desligamento. Não lê nem muda
 * opção, valor ou envio.
 *
 * Só um aperto marca clique para engolir, e `keydown` e `pointercancel` zeram a
 * marca: um clique de teclado nunca é engolido.
 */
export function protegerToqueFora(doc: Document = document): () => void {
  let engolir = false;
  let escolhidoEm = Number.NEGATIVE_INFINITY;

  const aoApertar = (evento: Event) => {
    engolir = false;
    // Botão direito ou do meio não vira clique.
    if ((evento as PointerEvent).button > 0) return;
    const alvo = evento.target as Element;
    let aberta: Element | null = null;
    try {
      aberta = doc.querySelector(".lista-da-loja select:open");
    } catch {
      // Navegador sem `:open`: não há lista desenhada para proteger.
    }
    const toqueDuplo =
      Date.now() - escolhidoEm < JANELA_DO_TOQUE_DUPLO_MS &&
      !alvo.closest(".lista-da-loja select");
    engolir = toqueDuplo || (aberta !== null && !aberta.contains(alvo));
  };
  const aoClicar = (evento: Event) => {
    if (!engolir) {
      if ((evento.target as Element).closest(".lista-da-loja option")) {
        escolhidoEm = Date.now();
      }
      return;
    }
    engolir = false;
    evento.preventDefault();
    evento.stopPropagation();
  };
  const zerar = () => {
    engolir = false;
  };

  const escutas = [
    ["pointerdown", aoApertar],
    ["click", aoClicar],
    ["pointercancel", zerar],
    ["keydown", zerar],
  ] as const;
  // Captura: antes de qualquer onClick da tela.
  for (const [tipo, ouvir] of escutas) doc.addEventListener(tipo, ouvir, true);
  return () => {
    for (const [tipo, ouvir] of escutas) {
      doc.removeEventListener(tipo, ouvir, true);
    }
  };
}
