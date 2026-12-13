const cores = new Map(
  (
    "branco:ffffff,branca:ffffff,preto:171717,preta:171717,cinza:9ca3af,chumbo:4b5563,grafite:374151," +
    "azul:2563eb,azul marinho:172554,marinho:172554,azul bebe:bfdbfe,celeste:7dd3fc,azul royal:1d4ed8," +
    "verde:15803d,verde militar:4b5320,musgo:606c38,oliva:808000,menta:a7f3d0,vermelho:dc2626,vinho:722f37,bordo:800020," +
    "rosa:f9a8d4,rosa pink:db2777,pink:db2777,nude:d8b4a0,bege:dbc8a4,areia:ddcba4,creme:fffdd0,off white:f5f2e9," +
    "marrom:783f23,caramelo:af6f32,cafe:4b2e24,amarelo:facc15,mostarda:c49a16,laranja:ea580c,roxo:7e22ce,lilas:c4b5fd," +
    "lavanda:e6e6fa,dourado:d4af37,prata:c0c0c0,jeans:4b7399,terracota:b65d43"
  )
    .split(",")
    .map((par) => {
      const [nome, hex] = par.split(":");
      return [nome, `#${hex}`];
    }),
);

function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

export function corDaVariacao(
  valor: string,
  hex?: string | null,
): string | null {
  if (hex && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex)) return hex;
  return cores.get(normalizar(valor)) ?? null;
}

/**
 * As cores que o painel mostra para TOCAR (em vez de digitar o nome). Saem do
 * mesmo dicionário acima: o hex de cada uma é o que a loja já desenha, então a
 * cor escolhida no painel nunca aparece sem amostra na loja.
 */
export const PALETA_DE_CORES: readonly { nome: string; hex: string }[] =
  /* @__PURE__ */ "Preto,Branco,Cinza,Azul,Azul marinho,Verde,Vermelho,Vinho,Rosa,Nude,Bege,Marrom,Amarelo,Laranja,Roxo,Lilás,Dourado,Prata"
    .split(",")
    .map((nome) => ({ nome, hex: cores.get(normalizar(nome)) ?? "#000000" }));

const MAIOR_CHAVE = Math.max(
  ...[...cores.keys()].map((chave) => chave.split(" ").length),
);

/** Separador real entre cores citadas: vírgula, barra, &, +, ; ou " e " / " com ". */
const SEPARADOR = /\s*[,/&+;]\s*|\s+(?:e|com)\s+/;

/**
 * A cor de um trecho SEM separador. Chaves de várias palavras ("azul
 * marinho") vencem as de uma palavra, sempre por palavra inteira. Se o trecho
 * cita mais de uma cor vizinha ("verde musgo"), é UM tom só: vale a última,
 * a mais específica.
 */
function corDoTrecho(trecho: string): string | undefined {
  const palavras = trecho.split(/[^a-z0-9]+/).filter(Boolean);
  const usada = palavras.map(() => false);
  const achadas: { posicao: number; hex: string }[] = [];
  for (let tamanho = MAIOR_CHAVE; tamanho >= 1; tamanho--) {
    for (let i = 0; i + tamanho <= palavras.length; i++) {
      if (usada.slice(i, i + tamanho).some(Boolean)) continue;
      const hex = cores.get(palavras.slice(i, i + tamanho).join(" "));
      if (!hex) continue;
      usada.fill(true, i, i + tamanho);
      achadas.push({ posicao: i, hex });
    }
  }
  return achadas.sort((a, b) => b.posicao - a.posicao)[0]?.hex;
}

/**
 * Cores (hex) citadas num nome composto, na ordem em que aparecem e sem
 * repetir. O nome inteiro vem primeiro; senão o nome é partido nos
 * separadores reais e cada trecho vira UMA cor (nunca bicolor sem separador).
 */
export function coresDoNome(valor: string): string[] {
  const inteiro = corDaVariacao(valor);
  if (inteiro) return [inteiro];
  const achadas = normalizar(valor)
    .split(SEPARADOR)
    .map(corDoTrecho)
    .filter((hex): hex is string => Boolean(hex));
  return [...new Set(achadas)];
}

/** Só Cor/Cores/Color ganham amostra de cor (Estampa e outros ficam em texto). */
export function nomeEhDeCor(nome: string): boolean {
  return /^(cor|cores|color)$/i.test(nome.trim());
}

/** Uma cor vira fundo liso; duas ou mais, faixas iguais com paradas duras. */
export function estiloDaAmostra(amostra: string[]): {
  backgroundColor?: string;
  backgroundImage?: string;
} {
  const [primeira] = amostra;
  if (!primeira) return {};
  if (amostra.length === 1) return { backgroundColor: primeira };
  const fatia = 100 / amostra.length;
  const paradas = amostra.map(
    (cor, i) => `${cor} ${i * fatia}% ${(i + 1) * fatia}%`,
  );
  return {
    backgroundImage: `linear-gradient(to bottom, ${paradas.join(", ")})`,
  };
}
