/**
 * Catálogo em trânsito -- quem sincroniza espera quem já está baixando.
 *
 * O DEFEITO (1ª visita): a configuração da loja (3 KB) chega antes do catálogo
 * (48 KB) e liga o motor de sincronização. A rodada de reconciliação (`catchUp`)
 * lê o cofre local, acha-o VAZIO -- o catálogo só é gravado depois de baixar --
 * e baixa tudo de novo, produto por produto. O mesmo catálogo pela rede duas
 * vezes, e a vitrine troca os cartões de lugar (o cofre devolve por ordem de id).
 *
 * O CONSERTO: `buscarProdutos` (StoreContext) ABRE um registro quando começa a
 * consulta do catálogo e o FECHA quando a consulta e a gravação no cofre
 * terminaram, de qualquer jeito. O `catchUp` espera esse registro ENQUANTO ele
 * estiver aberto antes de ler o cofre; se o download falhar, o registro fecha
 * e a rodada segue como sempre seguiu.
 *
 * SEM PRAZO CURTO (01/12/2026): a espera tinha prazo de 8 s. Numa loja grande
 * (1.500 produtos) no celular o download inicial passa disso; a rodada achava o
 * cofre ainda vazio e baixava tudo de novo em lotes de 100, disputando a rede
 * com o primeiro download. O download já tem prazo próprio (cada página do
 * catálogo, `lerCatalogoEmPaginas` no StoreContext), então ele SEMPRE termina
 * e fecha o registro. O único relógio que sobra é a rede de segurança abaixo,
 * maior que o download mais longo da cliente: ela existe para um registro que
 * nunca fecha (defeito) não prender a sincronização para sempre.
 *
 * Fica num módulo próprio, fora do motor, pelo mesmo motivo do
 * `geracao-do-cofre.ts`: o `StoreContext` precisa avisar sem depender do que
 * o motor exporta (testes substituem o motor inteiro).
 */

/**
 * Rede de segurança da espera: 30 minutos. O download mais longo da cliente é
 * de 50 páginas com prazo de 25 s cada (~21 min, StoreContext). O da lojista
 * pode levar até ~2x (~42 min): a fonte do painel que falha cai para a pública,
 * e as duas leem em páginas dentro do mesmo registro. Passado o prazo, a rodada
 * segue como se nada estivesse em voo -- no pior caso da lojista, o
 * comportamento de antes (o `catchUp` pode baixar de novo o que ainda chega);
 * fora dele, só um registro que nunca fechou (defeito) estaria segurando.
 */
export const REDE_DE_SEGURANCA_DA_ESPERA_DO_CATALOGO_MS = 30 * 60_000;

type Registro = { aberto: boolean; fim: Promise<void> };

/** Só a consulta MAIS NOVA conta: a lojista consulta duas vezes (cliente e painel). */
let maisNova: Registro | null = null;

/**
 * Anota que uma consulta do catálogo começou. Devolve o `fechar`, que TEM de
 * ser chamado quando ela termina -- no sucesso (depois da gravação no cofre),
 * na falha de rede, na gravação que falha e na consulta superada. Chamar
 * `fechar` mais de uma vez é inofensivo.
 */
export function abrirCatalogoEmVoo(): () => void {
  let encerrar!: () => void;
  const registro: Registro = {
    aberto: true,
    fim: new Promise<void>((resolve) => {
      encerrar = resolve;
    }),
  };
  maisNova = registro;
  return () => {
    registro.aberto = false;
    // Fechar uma consulta antiga não apaga a mais nova que já a substituiu.
    if (maisNova === registro) maisNova = null;
    encerrar();
  };
}

/** Há consulta do catálogo em voo agora? */
export function catalogoEmVoo(): boolean {
  return maisNova?.aberto === true;
}

/**
 * Espera a consulta mais nova do catálogo terminar, no máximo `prazoMs` (por
 * padrão, a rede de segurança: na prática, até o download terminar).
 * Nunca rejeita. Sem nada registrado volta na hora e NÃO cria relógio (quem
 * quiser evitar até o tique extra confere `catalogoEmVoo()` antes).
 * Se uma consulta ainda mais nova abrir durante a espera, espera por ela
 * também, dentro do MESMO prazo.
 */
export async function esperarCatalogoEmVoo(
  prazoMs: number = REDE_DE_SEGURANCA_DA_ESPERA_DO_CATALOGO_MS,
): Promise<void> {
  if (!catalogoEmVoo()) return;
  let estourou = false;
  let relogio: ReturnType<typeof setTimeout> | undefined;
  const prazo = new Promise<void>((resolve) => {
    relogio = setTimeout(() => {
      estourou = true;
      resolve();
    }, prazoMs);
  });
  try {
    while (!estourou && catalogoEmVoo()) {
      const esperado = maisNova as Registro;
      await Promise.race([esperado.fim, prazo]);
    }
  } finally {
    clearTimeout(relogio);
  }
}
