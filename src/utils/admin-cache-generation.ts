// Uma única geração para as consultas do painel e a limpeza de sessão.
let geracao = 0;

export function lerGeracaoDosCachesDeAdmin() {
  return geracao;
}

export function avancarGeracaoDosCachesDeAdmin() {
  geracao += 1;
}
