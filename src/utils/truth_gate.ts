/**
 * VOR (Verified Observation Runtime) - Truth Gate G17
 * Garante a integridade lógica dos dados no domínio do marketplace.
 */

export const ESTOQUE_MAXIMO_DA_VARIACAO = 10_000;

export interface VerificationReceipt {
  hash: string;
  timestamp: string;
  status: "VERIFIED" | "ABORTED";
  violations: string[];
  warnings?: string[];
}

/**
 * Serialização canônica: a mesma entrada lógica sempre produz a mesma string,
 * independente da ordem das chaves. Sem isto o hash do recibo mudaria à toa
 * conforme a ordem em que os campos foram montados.
 */
function canonicalize(value: unknown, seen: WeakSet<object>): string {
  if (value === null) return "null";
  if (value === undefined) return "undefined";

  const type = typeof value;
  if (type === "string") return JSON.stringify(value);
  if (type === "number") {
    // NaN e Infinity não sobrevivem ao JSON; precisam de marca própria para
    // não colidirem com null.
    return Number.isFinite(value as number)
      ? String(value)
      : `#${String(value)}`;
  }
  if (type === "boolean" || type === "bigint") return String(value);
  if (type === "function" || type === "symbol") return `#${type}`;

  const obj = value as object;
  if (seen.has(obj)) return "#circular";
  seen.add(obj);
  try {
    if (obj instanceof Date) return `#date(${obj.toISOString()})`;
    if (Array.isArray(obj)) {
      return `[${obj.map((item) => canonicalize(item, seen)).join(",")}]`;
    }
    // `entries` em vez de `keys` + acesso indexado: mesma saída, sem o acesso
    // dinâmico que o eslint marca como object-injection.
    const entries = Object.entries(obj as Record<string, unknown>)
      // Comparação crua de code units, não `localeCompare`: a ordenação tem
      // que ser idêntica em qualquer locale para o hash ser reproduzível.
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(
        ([key, item]) => `${JSON.stringify(key)}:${canonicalize(item, seen)}`,
      );
    return `{${entries.join(",")}}`;
  } finally {
    // Liberar permite que a mesma referência apareça duas vezes em ramos
    // irmãos sem ser confundida com ciclo.
    seen.delete(obj);
  }
}

/** FNV-1a de 32 bits. `Math.imul` mantém a multiplicação em 32 bits. */
function fnv1a(input: string, seed: number): number {
  let hash = seed;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/**
 * Digest de 64 bits (16 hex) do conteúdo, síncrono e sem dependência de
 * runtime. Duas passadas FNV-1a com semente e sufixo distintos.
 *
 * Deliberadamente NÃO é criptográfico: `crypto.subtle.digest` é assíncrono
 * (obrigaria `verifyProductAxiom` a virar async) e exige secure context. Como
 * o recibo não tem segredo nem verificador, SHA-256 não daria evidência de
 * adulteração aqui — quem forja o payload recalcula o hash do mesmo jeito.
 * O que o recibo precisa é identificar sem ambiguidade O QUE foi validado.
 */
function digest(input: string): string {
  const a = fnv1a(input, 0x811c9dc5);
  const b = fnv1a(`${input}vor-g17`, 0x9e3779b1);
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

type AxiomSubject = "product" | "variant";

/**
 * Coage para número finito, ou `null` se o valor não representa um número.
 *
 * Aceita string numérica de propósito: as comparações antigas já coagiam
 * (`"-5" < 0` é verdadeiro) e mudar isso quebraria qualquer caller que mande
 * campo de formulário cru. O que precisa cair fora é `null`, `NaN`, `""` e
 * texto — esses passavam batido pelas comparações e chegavam ao banco como
 * `null`, deixando o produto sem preço ou sem estoque.
 */
function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Emite o recibo, registra no console para a auditoria do enxame e aborta se
 * houver violação. Compartilhado por todos os verificadores para que produto e
 * variante não divirjam no formato do recibo nem na regra de abortagem.
 */
function issueReceipt(
  subject: AxiomSubject,
  payload: unknown,
  violations: string[],
  warnings: string[],
): VerificationReceipt {
  const status = violations.length === 0 ? "VERIFIED" : "ABORTED";
  const timestamp = new Date().toISOString();

  // O recibo tem que provar O QUE foi validado, não só que algo passou por
  // aqui: o digest cobre o payload inteiro mais o veredito e o instante.
  // `subject` entra junto para um produto e uma variante de campos
  // coincidentes não gerarem o mesmo recibo.
  const hash = digest(
    canonicalize(
      { subject, payload, status, violations, warnings, timestamp },
      new WeakSet<object>(),
    ),
  );

  const receipt: VerificationReceipt = {
    hash,
    timestamp,
    status,
    violations,
    warnings,
  };

  // Protocolo SROS: Registro de recibo para auditoria de enxame
  console.log(
    "%c[VOR-G17] Receipt Generated (%s): %s",
    "color: #10b981; font-weight: bold;",
    subject,
    hash,
    receipt,
  );

  if (status === "ABORTED") {
    console.error("[VOR-G17] Execution ABORTED due to violations", violations);
    // Ternário em vez de mapa indexado: o acesso dinâmico dispara o
    // security/detect-object-injection do eslint sem ganho nenhum aqui.
    const label = subject === "product" ? "Produto" : "Variante";
    throw new Error(`Validação de ${label} Falhou: ${violations.join(", ")}`);
  }

  return receipt;
}

/**
 * Menor preço À VENDA de um produto com variações: o preço base ou, se menor,
 * o `priceOverride` válido (número finito >= 0) de uma variação ATIVA do grupo
 * principal (o de nome menor, como o servidor escolhe o preço da compra), sem
 * olhar estoque. É a mesma regra de `precosPossiveis(produto, false)` em
 * `src/lib/preco-de-vitrine.ts`.
 *
 * Cópia de propósito: este arquivo NÃO PODE importar nada. Ele é carregado por
 * `node` puro (scripts/frota/carregar-catalogo.mjs, via
 * scripts/catalogo/listaDoCatalogo.ts), que não resolve import sem extensão, e
 * pelo Deno (tests/truth_gate_test.ts), que não resolve o alias "@/". O módulo
 * da vitrine, por sua vez, não pode ganhar ".ts" nos imports porque entra no
 * middleware (tsconfig.middleware.json proíbe). A paridade das duas contas é
 * travada por tests/front/truth-gate-menor-preco-a-venda-paridade-com-vitrine.test.ts
 * e a ausência de import por tests/front/truth-gate-nao-importa-nada-de-fora.test.ts.
 */
export function menorPrecoAVenda(price: number, variants: unknown[]): number {
  const ativas = variants.filter(
    (v: any) => v != null && typeof v === "object" && v.active,
  ) as any[];
  const grupos = new Map<unknown, any[]>();
  for (const variante of ativas) {
    const grupo = grupos.get(variante.name);
    if (grupo) grupo.push(variante);
    else grupos.set(variante.name, [variante]);
  }
  const nomePrincipal = Array.from(grupos.keys()).sort((a: any, b: any) =>
    a < b ? -1 : a > b ? 1 : 0,
  )[0];
  let menor = price;
  for (const variante of grupos.get(nomePrincipal) ?? []) {
    const o = variante.priceOverride;
    if (typeof o === "number" && Number.isFinite(o) && o >= 0) {
      menor = Math.min(menor, o === 0 ? 0 : o); // -0 vira 0
    }
  }
  return menor;
}

export const TruthGate = {
  /**
   * Verifica axiomas fundamentais de um produto.
   * VOR Implementation: Prova ou Abortagem.
   */
  verifyProductAxiom: (
    product: any,
    context?: { mode?: "create" | "patch" },
  ): VerificationReceipt => {
    const violations: string[] = [];
    const warnings: string[] = [];
    const isCreate = context?.mode === "create";

    const price = toFiniteNumber(product.price);
    const stock = toFiniteNumber(product.stock);
    const costPrice = toFiniteNumber(product.costPrice);
    const originalPrice = toFiniteNumber(product.originalPrice);

    // Axioma 0: na criação o produto tem que nascer inteiro.
    // Num patch, campo ausente quer dizer "não mexe nesse" — na criação quer
    // dizer produto sem nome, sem preço ou sem estoque entrando no catálogo.
    // Só `undefined` é testado aqui: valor presente porém inválido (null, NaN)
    // cai nas checagens abaixo, para o mesmo defeito não virar duas violações.
    if (isCreate) {
      if (product.name === undefined) {
        violations.push("Axiom violation: identity_required");
      }
      if (product.price === undefined) {
        violations.push("Axiom violation: price_required");
      }
      if (product.stock === undefined) {
        violations.push("Axiom violation: stock_required");
      }
    }

    // Axioma 0b: valor presente tem que ser número. `null`, `NaN` e texto
    // escapavam das comparações (`NaN < 0` é falso) e eram gravados como null.
    if (product.price !== undefined && price === null) {
      violations.push("Axiom violation: price_not_numeric");
    }
    if (product.stock !== undefined && stock === null) {
      violations.push("Axiom violation: stock_not_numeric");
    }
    // ...com uma exceção deliberada: `null` EXPLÍCITO em campo opcional é a
    // lojista mandando limpar, não lixo (ADMIN-050, #96).
    //
    // `preco_custo` e `preco_original` são colunas anuláveis, e o tipo do front
    // já é `number | null`. Sem esta exceção não existe forma de desfazer uma
    // promoção: mandar `null` era barrado aqui, e mandar `undefined` sumia no
    // caminho (o `!== undefined` do useProducts descarta a chave) — o painel
    // dizia "salvo" e o preço riscado continuava na loja.
    //
    // `price` e `stock` continuam recusando `null` logo acima: aquelas colunas
    // são obrigatórias, e null ali é produto sem preço no catálogo.
    if (
      product.costPrice !== undefined &&
      product.costPrice !== null &&
      costPrice === null
    ) {
      violations.push("Axiom violation: cost_price_not_numeric");
    }
    if (
      product.originalPrice !== undefined &&
      product.originalPrice !== null &&
      originalPrice === null
    ) {
      violations.push("Axiom violation: original_price_not_numeric");
    }

    // Axioma 1: Preço não pode ser negativo
    if (price !== null && price < 0) {
      violations.push("Axiom violation: price_non_negative");
    }

    // Axioma 2: Estoque dentro do limite termodinâmico
    if (stock !== null && stock > 10000) {
      violations.push("Axiom violation: stock_limit_exceeded");
    }

    // Axioma 2b: ...e o limite tem piso. O banco tem CHECK equivalente
    // (migration 20260307000000); validar aqui dá erro legível antes do 400.
    if (stock !== null && stock < 0) {
      violations.push("Axiom violation: stock_negative");
    }

    // Axioma 3: Nome do produto é mandatório (Identidade)
    if (
      product.name !== undefined &&
      (!product.name || String(product.name).trim().length === 0)
    ) {
      violations.push("Axiom violation: identity_null_error");
    }

    // Axioma 4: Validação Financeira
    if (costPrice !== null && costPrice < 0) {
      violations.push("Axiom violation: cost_price_negative");
    }
    // Sem a guarda `price > 0` de antes, que fazia preço zero com custo 50
    // passar sem aviso nenhum. `costPrice > 0` evita o falso positivo de um
    // brinde com custo zero avisar prejuízo contra si mesmo.
    if (
      costPrice !== null &&
      costPrice > 0 &&
      price !== null &&
      costPrice >= price
    ) {
      warnings.push(
        "Axiom warning: price_margin_negative (Prejuízo detectado)",
      );
    }

    // Axioma 5: Preço original (De:) deve ser maior que o menor preço à venda (opções ativas, sem olhar estoque)
    const menorAVenda =
      price !== null && price > 0 && Array.isArray(product.variants)
        ? menorPrecoAVenda(price, product.variants)
        : price;
    if (
      originalPrice !== null &&
      menorAVenda !== null &&
      originalPrice <= menorAVenda
    ) {
      violations.push(
        "Axiom violation: original_price_must_be_greater_than_promo_price",
      );
    }

    return issueReceipt("product", product, violations, warnings);
  },

  /**
   * Verifica axiomas de uma variante.
   *
   * Códigos de violação próprios, e não os do produto: a variante guarda
   * `priceOverride`/`stockIncrement`, então um recibo dizendo
   * "price_non_negative" mentiria sobre o que foi de fato validado.
   *
   * `context.costPrice` é o custo do produto pai, usado só para o axioma de
   * margem. Quando não é informado, a checagem de prejuízo é omitida — as
   * violações, que são o que aborta a persistência, não dependem dele.
   */
  verifyVariantAxiom: (
    variant: any,
    context?: { costPrice?: number | null },
  ): VerificationReceipt => {
    const violations: string[] = [];
    const warnings: string[] = [];

    const price = toFiniteNumber(variant.priceOverride);
    const stock = toFiniteNumber(variant.stockIncrement);

    // Axioma 0: valor presente (exceto null/undefined, que limpam ou preservam
    // o campo no patch) tem que ser número finito — `NaN`, `Infinity` e texto
    // escapavam das comparações e viravam `null` em JSON.stringify, e decimal
    // em `stockIncrement` quebrava cast `::integer` na RPC.
    if (
      variant.priceOverride !== undefined &&
      variant.priceOverride !== null &&
      price === null
    ) {
      violations.push("Axiom violation: variant_price_override_not_numeric");
    }
    if (
      variant.stockIncrement !== undefined &&
      variant.stockIncrement !== null
    ) {
      if (stock === null) {
        violations.push("Axiom violation: variant_stock_not_numeric");
      } else if (!Number.isInteger(stock)) {
        violations.push("Axiom violation: variant_stock_not_integer");
      }
    }

    // Axioma 1: Override de preço não pode ser negativo
    if (price !== null && price < 0) {
      violations.push("Axiom violation: variant_price_override_negative");
    }

    // Axioma 2: Estoque da variante dentro do limite termodinâmico
    if (stock !== null && stock > ESTOQUE_MAXIMO_DA_VARIACAO) {
      violations.push("Axiom violation: variant_stock_limit_exceeded");
    }

    // Axioma 3: Estoque da variante não pode ser negativo. `stock_increment`
    // alimenta direto a checagem de disponibilidade da RPC de pedido, e o
    // banco tem CHECK equivalente — validar aqui dá erro legível antes do 400.
    if (stock !== null && stock < 0) {
      violations.push("Axiom violation: variant_stock_negative");
    }

    // Axioma 4: Identidade — nome e valor são o que distinguem a variante
    if (
      variant.name !== undefined &&
      (!variant.name || String(variant.name).trim().length === 0)
    ) {
      violations.push("Axiom violation: variant_identity_null_error");
    }
    if (
      variant.value !== undefined &&
      (!variant.value || String(variant.value).trim().length === 0)
    ) {
      violations.push("Axiom violation: variant_value_null_error");
    }

    // Axioma 5: Margem — override abaixo do custo do pai é prejuízo. Warning e
    // não violação, para acompanhar o axioma equivalente do produto.
    const cost = context?.costPrice;
    if (
      cost !== undefined &&
      cost !== null &&
      price !== null &&
      price > 0 &&
      cost >= price
    ) {
      warnings.push(
        "Axiom warning: variant_price_margin_negative (Prejuízo detectado)",
      );
    }

    return issueReceipt("variant", variant, violations, warnings);
  },
};
