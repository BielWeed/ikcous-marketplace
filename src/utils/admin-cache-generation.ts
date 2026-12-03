// Uma única geração para as consultas do painel e a limpeza de sessão.
let geracao = 0;
const limpadores = new Set<() => void>();

export function lerGeracaoDosCachesDeAdmin() {
  return geracao;
}

export function registrarLimpadorDeCachesDeAdmin(fn: () => void): () => void {
  limpadores.add(fn);
  return () => {
    limpadores.delete(fn);
  };
}

export function avancarGeracaoDosCachesDeAdmin() {
  geracao += 1;
  for (const limpar of Array.from(limpadores)) {
    try {
      limpar();
    } catch (erro) {
      console.error("[admin-cache] limpador de sessão falhou:", erro);
    }
  }
}
