import { QuadradinhoDoIcone } from "@/components/checkout/CartoesDeResumo";
import {
  LogoDaTransportadora,
  SeloDoAgregador,
} from "@/components/shipping/MarcaDoFrete";
import { BotaoWhatsapp } from "@/components/ui/custom/BotaoWhatsapp";
import { useContextoDoFreteDaLoja } from "@/contexts/ContextoDoFreteDaLoja";
import { useStore } from "@/contexts/StoreContext";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { abrirWhatsapp } from "@/lib/abrir-whatsapp";
import { sessionStorageSeguro } from "@/lib/armazenamento-seguro";
import {
  type OrigemDaEscolhaDoFrete,
  resolverEscolhaDoFrete,
} from "@/lib/auto-selecao-de-frete";
import { destaquesDoFrete } from "@/lib/destaques-do-frete";
import { chaveDaLinha } from "@/lib/escolhas-do-item";
import { precoFinalDaOpcao } from "@/lib/estrategias-de-frete";
import { ehModalidadeDaLoja, ehRetiradaNaLoja } from "@/lib/guarda-de-frete";
import { lojaTemWhatsapp } from "@/lib/loja-tem-whatsapp";
import { marcaDoFrete } from "@/lib/marca-do-frete";
import {
  codigoDoErroDeEdgeFunction,
  mensagemAmigavelErroEdgeFunction,
} from "@/lib/mensagens-erro";
import {
  MENSAGEM_CONEXAO_LENTA,
  PRAZO_DA_CONSULTA_DO_CHECKOUT_MS,
  PRAZO_DA_COTACAO_DO_FRETE_MS,
  aguardarComPrazo,
  ehConsultaSemResposta,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { precoVendido } from "@/lib/preco-vendido";
import {
  lerRetiradaEscolhida,
  limparRetiradaEscolhida,
  salvarRetiradaEscolhida,
} from "@/lib/retirada-escolhida";
import { buscarRevisaoConfigFrete } from "@/lib/revisao-do-frete";
import { supabase } from "@/lib/supabase";
import { limparTelefoneBrasileiro } from "@/lib/telefone-br";
import { formatCurrency } from "@/lib/utils";
import type { CartItem, ShippingOption } from "@/types";
import { haptic } from "@/utils/haptic";
import { motion } from "framer-motion";
import {
  AlertCircle,
  Check,
  MapPin,
  RefreshCw,
  Sparkles,
  Store,
  Truck,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";

/**
 * Janela de debounce para recotar após mudança no carrinho (produto,
 * variante ou quantidade). 700ms é o meio da faixa 600–800ms: curto o
 * bastante para não parecer travado quando a cliente para de clicar, longo o
 * bastante para absorver uma rajada de cliques em "+"/"-" numa chamada só.
 */
const SHIPPING_RECALC_DEBOUNCE_MS = 700;

/**
 * Validade do cache de frete NO NAVEGADOR.
 *
 * 2 h é exatamente o prazo que a edge function usa para considerar uma cotação
 * recente (`twoHoursAgo` em `supabase/functions/calculate-shipping/index.ts`,
 * no CACHE LOOKUP). Acima disso ela recalcularia de qualquer jeito — servir do
 * navegador seria fabricar um frescor que o servidor não daria.
 *
 * 🔴 Este prazo NÃO é o mesmo assunto que a janela de 24 h do `WHERE` da RPC
 * que valida o pedido, e um não implica o outro: **encurtar o prazo do BANCO
 * causa RECUSA** na cara de quem já clicou em finalizar; **encurtar este aqui
 * causa RECÁLCULO**. Botões parecidos, consequências opostas.
 */
const SHIPPING_CACHE_TTL_MS = 2 * 60 * 60 * 1000;

/**
 * As duas frases que `calculateShipping` lança ANTES de chegar ao SDK de
 * Edge Function (ver `catch` logo abaixo) — escritas pelo PRÓPRIO componente,
 * já em português. `mensagemAmigavelErroEdgeFunction` (src/lib/mensagens-erro.ts)
 * as reconhece por comparação de TEXTO EXATO via `mensagensSeguras` e as
 * deixa passar direto, em vez de as trocar pelo genérico.
 *
 * Constantes, não dois literais soltos: até 22/08/2026 esta frase existia
 * duas vezes no arquivo (aqui e na lista de `mensagensSeguras`), sem nada
 * amarrando as duas — editar uma sem lembrar da outra fazia quem está
 * OFFLINE ler "Não foi possível calcular o frete agora. Tente novamente em
 * instantes." em vez do aviso de conexão, o conselho errado para quem não
 * tem internet nenhuma. Usar a MESMA constante nos dois lugares torna essa
 * divergência impossível de compilar, em vez de só impossível de passar num
 * teste que alguém pode esquecer de rodar.
 */
const MENSAGEM_SEM_CONEXAO_FRETE = "Sem conexão com a internet.";
const MENSAGEM_FALHA_AO_COTAR = "Falha ao cotar frete.";
// Sem campo de CEP na tela, o conselho é conferir o CEP DO ENDEREÇO — a
// frase antiga ("Confira o número") apontava para um campo que não existe.
const MENSAGEM_CEP_NAO_ENCONTRADO =
  "CEP não encontrado. Confira o CEP do endereço de entrega.";
// Caça 10 (lote 228): a edge avisa quando a cotação saiu incompleta
// (`cotacaoIncompleta`: só a retirada, transportadora fora do ar) ou parcial
// (`cotacaoParcial`: uma transportadora não respondeu). Em qualquer das duas
// a cliente vê a frase e a lista NÃO é guardada no navegador por 2 h.
const AVISO_COTACAO_INCOMPLETA =
  "Não conseguimos calcular a entrega agora. Tente de novo em instantes ou retire na loja.";
const AVISO_COTACAO_PARCIAL =
  "Algumas transportadoras não responderam agora. Toque em Tentar de novo para ver todas as opções.";
// Definitiva para aquele CEP: sem "Tentar de novo" (refaz a mesma recusa).
const FRASE_FORA_DA_AREA = "Esta loja entrega apenas na região dela.";
const FRASE_SEM_COBERTURA =
  "As transportadoras da loja não oferecem entrega para este CEP com os itens do seu carrinho. Confira o CEP ou fale com a loja.";
// LOTE-764: peso/medida acima do limite (`motivo: "acima_do_limite"` junto do
// `sem_cobertura`) e as duas recusas com a retirada oferecida (resposta 200 só
// com a retirada e o `codigo`). Todas definitivas: repetir repete a recusa.
const FRASE_DO_LIMITE =
  "Este pedido passa do limite de peso ou de medidas da transportadora.";
const VOCE_PODE_RETIRAR = " Você pode retirar na loja.";
const FRASE_ACIMA_DO_LIMITE = `${FRASE_DO_LIMITE} Fale com a loja.`;
const FRASE_ACIMA_DO_LIMITE_COM_RETIRADA = FRASE_DO_LIMITE + VOCE_PODE_RETIRAR;
const FRASE_SEM_COBERTURA_COM_RETIRADA = `Não entregamos neste CEP com os itens do seu carrinho.${VOCE_PODE_RETIRAR}`;
// O servidor recusou o carrinho (item que não é um item de verdade): repetir a
// consulta com o mesmo carrinho devolve a mesma recusa.
const FRASE_CARRINHO_INVALIDO =
  "Seu carrinho mudou. Volte ao carrinho e confira os itens.";
// A loja ainda não preencheu o endereço (sem CEP de origem — edge 409
// `loja_sem_cep_de_origem`): só a lojista desfaz. As MESMAS frases do topo do
// checkout (`FRASE_LOJA_SEM_FRETE*` em CheckoutView), para a calculadora logo
// abaixo não contradizer o aviso com um "Tente novamente".
const CODIGO_LOJA_SEM_CEP_DE_ORIGEM = "loja_sem_cep_de_origem";
const FRASE_LOJA_SEM_FRETE =
  "Esta loja ainda não calcula o frete pelo app. Fale com a loja.";
// A loja nova que ainda não confirmou a entrega na cidade (edge 409
// `loja_se_preparando_para_entregar`, migration 20261655000000): só a lojista
// desfaz (tocar "Está certo" no painel). Definitiva; com WhatsApp, o botão de
// combinar a entrega aparece embaixo.
const FRASE_LOJA_SE_PREPARANDO_PARA_ENTREGAR =
  "Esta loja ainda está se preparando para entregar.";
const FRASE_LOJA_SEM_FRETE_E_SEM_CONTATO =
  "Esta loja ainda não calcula o frete pelo app e não cadastrou um contato aqui. Procure a loja pelos canais em que você a conheceu.";
// Recusas DEFINITIVAS para aquele CEP (ou carrinho, ou loja) — "fora da área",
// "CEP não encontrado" (r57-c), "carrinho inválido" e "loja sem CEP de
// origem": repetir a consulta devolve a mesma resposta, gasta o limite de
// consultas de frete da loja e suja o histórico de cotações da lojista. Sem o
// botão; trocar o endereço recota sozinho (efeito de `cepDestino`) e mexer no
// carrinho também.
const FRASES_DEFINITIVAS = new Set<string>([
  FRASE_FORA_DA_AREA,
  FRASE_SEM_COBERTURA,
  FRASE_ACIMA_DO_LIMITE,
  FRASE_ACIMA_DO_LIMITE_COM_RETIRADA,
  FRASE_SEM_COBERTURA_COM_RETIRADA,
  MENSAGEM_CEP_NAO_ENCONTRADO,
  FRASE_CARRINHO_INVALIDO,
  FRASE_LOJA_SEM_FRETE,
  FRASE_LOJA_SEM_FRETE_E_SEM_CONTATO,
  FRASE_LOJA_SE_PREPARANDO_PARA_ENTREGAR,
]);
// Recusas do servidor que têm frase própria (escolhida pelo `codigo`, nunca
// pelo texto vindo de fora).
const FRASE_POR_CODIGO_DA_EDGE = new Map<string, string>([
  ["cep_invalido", MENSAGEM_CEP_NAO_ENCONTRADO],
  [
    "muitas_consultas",
    "Muitas consultas de frete em pouco tempo. Aguarde alguns minutos e tente de novo.",
  ],
  ["fora_da_area", FRASE_FORA_DA_AREA],
  ["sem_cobertura", FRASE_SEM_COBERTURA],
  ["acima_do_limite", FRASE_ACIMA_DO_LIMITE],
  ["loja_se_preparando_para_entregar", FRASE_LOJA_SE_PREPARANDO_PARA_ENTREGAR],
  ["carrinho_invalido", FRASE_CARRINHO_INVALIDO],
  [
    "carrinho_grande_demais",
    "O carrinho tem itens demais para calcular o frete de uma vez. Tire alguns itens e tente de novo.",
  ],
]);

/**
 * CACHE V2 (release 1.5.3 — retirada na loja). O PWA atualiza por "prompt":
 * a 1.5.2 segue aberta ao lado da 1.5.3, no MESMO localStorage. A 1.5.2 lê
 * `ikcous_shipping_cache_<CEP>` e auto-seleciona a opção mais barata — se a
 * 1.5.3 gravasse ali uma lista com a retirada (R$ 0), a 1.5.2 escolheria a
 * retirada sem chamar a edge. Por isso a 1.5.3 lê e grava SÓ nesta chave
 * (que a 1.5.2 nunca lê) e nunca toca a antiga. O prefixo é o mesmo de
 * sempre: o logout (`AuthContext.tsx`) limpa as duas pela varredura por
 * `ikcous_shipping_cache_`.
 */
export function chaveDoCacheDeFrete(cepSoDigitos: string): string {
  return `ikcous_shipping_cache_v2_${cepSoDigitos}`;
}

/** O cache de frete é só um atalho: disco cheio (QuotaExceededError) ou
 * armazenamento bloqueado não pode derrubar a cotação já calculada. */
function gravarNoCache(chave: string, valor: string): void {
  try {
    localStorage.setItem(chave, valor);
  } catch (e) {
    console.warn("[ShippingCalculator] Cache de frete não gravado:", e);
  }
}

/** Leitura e remoção também: armazenamento bloqueado (SecurityError) vira
 * "sem cache", e a cotação segue pela rede. */
function lerDoCache(chave: string): string | null {
  try {
    return localStorage.getItem(chave);
  } catch {
    return null;
  }
}

function removerDoCache(chave: string): void {
  try {
    localStorage.removeItem(chave);
  } catch {
    // Sem armazenamento não há cache velho para apagar.
  }
}

interface EnvelopeDeCacheDeFrete {
  /**
   * `contextoDaLojaParaFrete` (src/contexts/ContextoDoFreteDaLoja.ts) da loja
   * quando a cotação saiu.
   */
  contexto: string;
  /** Assinatura do carrinho que gerou esta cotação (mesmo formato de `cartSignature`). */
  assinatura: string;
  /** `Date.now()` de quando a cotação foi gravada. */
  gravadoEm: number;
  opcoes: ShippingOption[];
  /**
   * R1-2 (release 1.5.7): a revisão da configuração de frete sob a qual
   * ESTA cotação foi feita — vem de `data.revisaoConfig` na resposta da
   * edge. `null`/ausente (edge sem o campo, ou envelope de antes desta
   * release) trava a leitura em `cotacaoAindaBateComARevisao`: sem saber a
   * revisão de então, não dá para provar que ainda é a de agora.
   */
  revisaoConfig?: string | null;
}

/**
 * Decide se uma entrada do cache local pode virar preço na tela.
 *
 * A chave (`chaveDoCacheDeFrete`) diz só o CEP. Quem responde "de qual
 * carrinho isto veio?" e "quando foi cotado?" é o próprio conteúdo — por isso a
 * validação mora aqui e não na chave: manter UMA entrada por CEP preserva os
 * dois consumidores que já dependem do formato exato da chave (o `removeItem`
 * da invalidação por mudança de carrinho, logo abaixo, e a varredura por
 * prefixo do logout em `AuthContext.tsx`) e impede o `localStorage` de crescer
 * uma entrada nova a cada combinação de carrinho — estouro de cota ali cai no
 * `catch` de `calculateShipping` e apagaria uma cotação boa da tela.
 *
 * Devolve `null` — ou seja, "não tem cache" — para tudo que não for uma
 * cotação do carrinho de agora, gravada dentro da validade. A lista crua (o
 * formato anterior a 22/08/2026, que ainda está no navegador das clientes) cai
 * na checagem de `assinatura`: uma lista não tem esse campo, e não há como
 * saber de qual carrinho ela veio. Não há guarda separada para ela de
 * propósito — foi medido que uma guarda de formato não decidia caso nenhum que
 * a checagem de assinatura já não decidisse.
 */
export function cotacaoCacheadaQueAindaServe(
  bruto: unknown,
  assinaturaAtual: string,
  agora: number,
  contextoAtual: string,
): ShippingOption[] | null {
  if (!bruto || typeof bruto !== "object") return null;

  const envelope = bruto as Partial<EnvelopeDeCacheDeFrete>;

  // Envelope sem contexto (formato anterior à 1.5.3) ou de outra config da
  // loja: não se sabe se a lista ainda é a que a edge daria agora — recota.
  if (
    typeof envelope.contexto !== "string" ||
    envelope.contexto !== contextoAtual
  ) {
    return null;
  }

  if (
    typeof envelope.assinatura !== "string" ||
    envelope.assinatura !== assinaturaAtual
  ) {
    return null;
  }

  if (
    typeof envelope.gravadoEm !== "number" ||
    !Number.isFinite(envelope.gravadoEm)
  ) {
    return null;
  }

  // Idade negativa = relógio andou para trás (ou data adulterada). Recusar é o
  // lado seguro: o preço do frete entra no total do pedido.
  const idade = agora - envelope.gravadoEm;
  if (idade < 0 || idade > SHIPPING_CACHE_TTL_MS) return null;

  if (!Array.isArray(envelope.opcoes) || envelope.opcoes.length === 0) {
    return null;
  }

  return envelope.opcoes as ShippingOption[];
}

/**
 * A ÚLTIMA guarda antes de servir um acerto de cache (R1-2): mesmo com
 * contexto, assinatura e validade batendo, a lojista pode ter mudado a
 * configuração do frete (ligado/desligado provedor, trocado serviço,
 * mudado seguro) DEPOIS que esta cotação foi gravada — e o preço mudaria.
 * `revisaoAtual` vem de `buscarRevisaoConfigFrete()`, chamada fresca a cada
 * tentativa de servir cache; `revisaoDoCache` vem do envelope.
 *
 * Fail closed: só serve quando as DUAS são texto não vazio e IGUAIS. Se a
 * revisão atual não carregou (rede fora do ar, edge sem o campo ainda) ou o
 * envelope é de antes desta guarda existir, a resposta é `false` — recotar
 * custa uma chamada a mais; servir errado custa cobrar frete que a lojista
 * já mudou.
 */
export function cotacaoAindaBateComARevisao(
  revisaoDoCache: unknown,
  revisaoAtual: string | null,
): boolean {
  return (
    typeof revisaoAtual === "string" &&
    revisaoAtual.length > 0 &&
    typeof revisaoDoCache === "string" &&
    revisaoDoCache === revisaoAtual
  );
}

/**
 * Em que pé está o frete do destino corrente. O pai que FECHA pedido
 * (checkout) usa isto para travar o Finalizar enquanto a cotação ainda não
 * é do destino/carrinho de agora:
 *   - `sem-destino`: não há endereço (ou CEP completo) para cotar;
 *   - `ocioso`: há destino, mas o carrinho está vazio;
 *   - `cotando`: cotação em voo OU recotação agendada (carrinho mudou) — o
 *     preço na tela, se houver, é de outra rodada;
 *   - `pronto`: há opções do destino e do carrinho correntes;
 *   - `vazio`: a cotação voltou sem opção nenhuma;
 *   - `erro`: a cotação falhou (há "Tentar de novo").
 */
export type StatusDaCotacao =
  | "sem-destino"
  | "ocioso"
  | "cotando"
  | "pronto"
  | "vazio"
  | "erro";

export interface DestinoExibido {
  /** Apelido do endereço cadastrado ("Casa", "Trabalho"). */
  apelido?: string | null;
  /** Uma linha: rua, número, bairro, cidade/UF, CEP. */
  resumo?: string | null;
}

interface ShippingCalculatorProps {
  cart: CartItem[];
  selectedOption: ShippingOption | null;
  /**
   * `selectedOption` foi um TOQUE da cliente (`true`) ou a regra da casa
   * que escolheu sozinha (`false`)? Vive no CartContext ao lado da opção —
   * sobrevive à remontagem (carrinho → checkout → volta). Só a escolha da
   * cliente é preservada numa cotação nova; a automática é refeita contra
   * a lista de agora (a mais barata). Sem a prop, vale só o que foi tocado
   * NESTA montagem.
   */
  selecaoEscolhidaPelaCliente?: boolean;
  /** `origem` diz quem escolheu — o pai guarda junto com a opção. */
  onSelectOption: (
    option: ShippingOption | null,
    origem?: OrigemDaEscolhaDoFrete,
  ) => void;
  onCepValidated?: (cep: string) => void;
  /**
   * CEP do destino efetivo de entrega (endereço escolhido ou principal; para
   * o convidado, o CEP completo do formulário). É a ÚNICA fonte do destino:
   * não existe mais campo de CEP aqui. Chegou ou trocou ⇒ a cotação anterior
   * cai na hora e a nova sai sozinha; sumiu ⇒ nada de preço na tela.
   */
  cepDestino?: string | null;
  /**
   * CEP para o qual a opção `selectedOption` foi cotada (`shippingCep` do
   * CartContext). Remontar a calculadora no MESMO destino não derruba a
   * escolha da cliente — a recotação devolve o objeto fresco do mesmo
   * serviço. Escolha de OUTRO destino cai.
   */
  cepDaSelecao?: string | null;
  /** O que mostrar como destino ("Entrega para Casa" + resumo). */
  destino?: DestinoExibido | null;
  /** Botão/ação ao lado do destino (trocar ou cadastrar endereço). */
  acaoDoEndereco?: React.ReactNode;
  /** Texto quando não há destino para cotar. */
  mensagemSemDestino?: string;
  onStatusChange?: (status: StatusDaCotacao) => void;
  /**
   * R1-2/R2-8: incrementar este número força uma recotação de REDE do
   * destino atual, ignorando o cache do navegador — o checkout usa isto
   * quando descobre, antes de criar o pedido, que a configuração de frete
   * mudou desde que a opção escolhida foi cotada. `undefined` (padrão) ou
   * valor repetido não fazem nada.
   */
  forcarNovaCotacaoEm?: number;
  /**
   * CHECKOUT COMPACTO (23/09/2026): usada SÓ pelo checkout — o carrinho
   * continua igual, sem a prop. Com `modoResumo` e a cotação PRONTA e uma
   * opção ESCOLHIDA, a lista de opções fica escondida atrás de um resumo
   * (logo/nome + "via" + prazo + preço + botão "Trocar"); qualquer outro
   * estado — carregando, erro, vazio, sem destino, sem seleção — mostra o
   * corpo INTEIRO de sempre, nunca esconde erro nem "Tentar de novo".
   * Escolher outra opção na lista expandida recolhe de volta ao resumo,
   * já com a opção nova.
   */
  modoResumo?: boolean;
  /**
   * PEDIDO EM ENVIO (13/11/2026): só o checkout passa (`isSubmitting`). Com
   * `true`, o "Trocar", os cartões de opção e o "Tentar de novo" ficam
   * desabilitados — nada que possa trocar a modalidade (entrega x retirada)
   * ou o frete chega ao `onSelectOption` enquanto o envio carrega o valor
   * capturado no clique de "Finalizar". Sem a prop (carrinho): tudo como
   * sempre.
   */
  bloqueado?: boolean;
  /**
   * RETIRADA QUE SOBREVIVE AO RECARREGAR: id da conta de quem está comprando
   * (`null`/ausente = convidado). É o DONO da marca de "escolhi retirar" no
   * `sessionStorage` (`retirada-escolhida.ts`): marca de outra conta nunca
   * restaura. Os dois chamadores passam `user?.id ?? null`.
   */
  contaDoCliente?: string | null;
}

/**
 * Frase do prazo. Prazo 0 (release 1.5.7, EMENDA R1-4): "no mesmo dia" —
 * nunca "até 0 dia útil". O frete grátis por produto (`free-shipping-promo`,
 * provider "free") sai da edge com `deliveryDays: 3` FIXO, sem transportadora
 * cotada: o preço é real, o prazo não — sem frase de prazo.
 */
function prazoDaOpcao(option: ShippingOption): string | null {
  if (option.id === "free-shipping-promo" || option.provider === "free") {
    return null;
  }
  if (option.deliveryDays === 0) return "Entrega no mesmo dia";
  const plural = option.deliveryDays > 1;
  // A entrega própria (provider "local") tem o prazo digitado pela lojista em
  // "dias" no painel: a frase não vira "úteis", que é de transportadora.
  if (option.provider === "local") {
    return `Entrega em até ${option.deliveryDays} ${plural ? "dias" : "dia"}`;
  }
  return `Entrega em até ${option.deliveryDays} ${
    plural ? "dias úteis" : "dia útil"
  }`;
}

function soDigitosDoCep(valor: string | null | undefined): string {
  return (valor ?? "").replace(/\D/g, "");
}

// FRETE V3 (T3, 23/09/2026): não existe mais um "isFree" GLOBAL vindo de
// fora — cada modalidade tem sua própria regra (local recalcula aqui,
// nacional já vem final da edge), e por isso não há mais wrapper de
// contexto: a calculadora sempre lê a `config` da loja diretamente (abaixo)
// e decide o preço CARTÃO A CARTÃO. Ver
// tests/front/shipping-calculator-preco-por-modalidade.test.tsx.
export function ShippingCalculator({
  cart,
  selectedOption,
  selecaoEscolhidaPelaCliente,
  onSelectOption,
  onCepValidated,
  cepDestino,
  cepDaSelecao,
  destino,
  acaoDoEndereco,
  mensagemSemDestino = "Cadastre um endereço de entrega para ver o frete e o prazo.",
  onStatusChange,
  forcarNovaCotacaoEm,
  modoResumo,
  bloqueado = false,
  contaDoCliente = null,
}: ShippingCalculatorProps) {
  // Fora do StoreProvider (peça montada sozinha em teste/storybook) o
  // `useStore` real quebraria — mas todo chamador de produção (CartView,
  // CheckoutView) já vive dentro dele, mesmo contrato de hoje.
  const { config } = useStore();
  const temWhatsappDaLoja = lojaTemWhatsapp(config.whatsappNumber);
  const mensagemSemEntrega = temWhatsappDaLoja
    ? "Esta loja ainda não entrega neste CEP pelo site. Combine com a loja."
    : "Esta loja ainda não entrega neste CEP. Confira se o CEP está certo.";
  const isOffline = useOnlineStatus({ passivo: true });
  // Contexto da loja da cotação (cache v2). Fora do StoreProvider (peça
  // montada sozinha) vale o contexto "sem config" — estável, o cache segue
  // servindo.
  const contextoDaLoja = useContextoDoFreteDaLoja();
  const contextoDaLojaRef = useRef(contextoDaLoja);
  contextoDaLojaRef.current = contextoDaLoja;
  const [loading, setLoading] = useState(false);
  const [options, setOptions] = useState<ShippingOption[]>([]);
  // A recotação do mesmo CEP não apaga o anúncio enquanto está em voo.
  const [cotacaoAnunciada, setCotacaoAnunciada] = useState<{
    entregas: number;
    retirada: boolean;
  } | null>(null);
  const anunciarOpcoes = (opcoes: ShippingOption[]) => {
    const entregas = opcoes.filter(
      (opcao) => !ehRetiradaNaLoja(opcao.id),
    ).length;
    setCotacaoAnunciada({ entregas, retirada: entregas < opcoes.length });
  };
  const [error, setError] = useState<string | null>(null);
  // "Loja sem frete" com ou sem contato depende do WhatsApp da loja, que pode
  // chegar DEPOIS do 409 (config ainda carregando, ou a lojista cadastra ao
  // vivo): a frase é escolhida ao desenhar, como no topo do checkout — nunca
  // a guardada no momento do erro, que contradiria o aviso de cima.
  const erroExibido =
    error === FRASE_LOJA_SEM_FRETE ||
    error === FRASE_LOJA_SEM_FRETE_E_SEM_CONTATO
      ? temWhatsappDaLoja
        ? FRASE_LOJA_SEM_FRETE
        : FRASE_LOJA_SEM_FRETE_E_SEM_CONTATO
      : error;
  // Aviso de cotação incompleta/parcial: aparece com "Tentar de novo" MAS não
  // é `error` — as opções que vieram (a retirada, por exemplo) seguem
  // escolhíveis e o status continua "pronto".
  const [aviso, setAviso] = useState<string | null>(null);
  const [avisarTrocaDaRetirada, setAvisarTrocaDaRetirada] = useState(false);
  // HONESTIDADE (onda D-1): guarda se a ÚLTIMA cotação concluída voltou sem
  // opção nenhuma (edge devolve `options: []` — loja sem transportadora
  // conectada, frente C). É o que permite mostrar o estado "A calcular" em
  // vez de silêncio.
  const [cotouSemOpcoes, setCotouSemOpcoes] = useState(false);
  // DESTAQUES (release 1.5.7): a lista nasce recolhida — só os destaques (e
  // a retirada/local, que seguem à parte) aparecem; "+ Ver outras opções"
  // revela o resto. Recolher de novo NÃO esconde a escolha atual (mais
  // abaixo, na hora de montar a lista): contrato §6, "recolher não troca a
  // escolha".
  const [outrasExpandidas, setOutrasExpandidas] = useState(false);
  const idDasOutrasOpcoes = useId();
  // MODO RESUMO (checkout compacto): começa recolhido — `podeResumir`,
  // calculado mais abaixo (depende de `status`), é quem decide se o resumo
  // chega a aparecer. `Trocar` abre; escolher uma opção nova na lista
  // aberta fecha de novo (ver o onClick de `renderizarCartaoDeOpcao`).
  const [detalhesAbertosNoResumo, setDetalhesAbertosNoResumo] = useState(false);
  // A lista some ao escolher (o botão focado some junto): o foco vai para o
  // "Trocar" que reaparece — só quando a escolha veio da lista aberta.
  const focarTrocarRef = useRef(false);
  const listaDeOpcoesRef = useRef<HTMLDivElement>(null);

  // "Trocar" também some ao abrir: leva o foco à escolha atual (ou à
  // primeira disponível) depois que a lista montar, nunca na carga inicial.
  useEffect(() => {
    if (!detalhesAbertosNoResumo) return;
    const quadro = requestAnimationFrame(() => {
      const lista = listaDeOpcoesRef.current;
      const opcao =
        lista?.querySelector<HTMLButtonElement>(
          'button[aria-pressed="true"]:not(:disabled)',
        ) ??
        lista?.querySelector<HTMLButtonElement>(
          "button[aria-pressed]:not(:disabled)",
        );
      opcao?.focus();
    });
    return () => cancelAnimationFrame(quadro);
  }, [detalhesAbertosNoResumo]);

  // Lacre de sequência: cada `calculateShipping` tira um número; só quem tem
  // o número MAIS RECENTE pode escrever o resultado na tela. Sem isso, duas
  // cotações em voo ao mesmo tempo (ex.: carrinho vai para 2un e, antes da
  // resposta chegar, vai para 3un de novo — ou o endereço troca de cidade)
  // correm risco de a mais VELHA responder por último e sobrescrever a mais
  // nova. Ver tests/front/shipping-calculator-nao-sobrescreve-com-cotacao-antiga.test.tsx.
  const reqRef = useRef(0);

  // CEP (só dígitos) que as cotações desta calculadora estão servindo. Ref, e
  // não estado: o timer da recotação por carrinho e o "Tentar de novo" leem o
  // destino de AGORA — um closure antigo cotaria o endereço anterior.
  const cepAdotadoRef = useRef<string | null>(null);
  // Assinatura do carrinho da cotação que está na tela: opções de outro
  // carrinho nunca contam como "pronto".
  const assinaturaCotadaRef = useRef<string | null>(null);

  // Timer do debounce de recotação por mudança de carrinho. Guardado em ref
  // para que `calculateShipping` possa CANCELAR um debounce ainda pendente
  // assim que uma cotação de verdade começa. Ver
  // tests/front/shipping-calculator-cotacao-manual-cancela-debounce-pendente.test.tsx.
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // A seleção VIVA: a prop muda a cada clique numa opção, mas o
  // `calculateShipping` em execução fecha sobre a seleção do render em que
  // a COTAÇÃO saiu. Com cotação em voo, um clique novo era REVERTIDO pela
  // resposta. Este ref espelha a prop POR RENDER e é a ENTRADA de
  // `resolverEscolhaDoFrete` — mesma modalidade na lista nova ⇒ objeto NOVO
  // (preço fresco); modalidade sumida ⇒ a mais barata; seleção nula ⇒ a mais
  // barata.
  const selecaoVivaRef = useRef(selectedOption);
  selecaoVivaRef.current = selectedOption;

  // QUEM ESCOLHEU a seleção viva (captura do dono, 23/09/2026). Com a prop
  // (CartContext), ela é a fonte — espelhada por render como a seleção. Sem
  // a prop, a memória é o id tocado NESTA montagem. Os dois refs são
  // gravados também no clique, síncronos: uma resposta que pousa antes do
  // re-render do pai já enxerga a escolha da cliente.
  const idTocadoNestaMontagemRef = useRef<string | null>(null);
  const escolhaDaClienteViaPropRef = useRef(selecaoEscolhidaPelaCliente);
  escolhaDaClienteViaPropRef.current = selecaoEscolhidaPelaCliente;
  const selecaoVivaEhDaCliente = (): boolean => {
    const viva = selecaoVivaRef.current;
    if (!viva) return false;
    return (
      escolhaDaClienteViaPropRef.current ??
      idTocadoNestaMontagemRef.current === viva.id
    );
  };

  // RETIRADA QUE SOBREVIVE AO RECARREGAR (laudo do cético, 1.5.330): ao
  // recarregar, a seleção viva nasce vazia (estado de React) e a regra da casa
  // escolheria a entrega mais barata no lugar da retirada que a cliente tinha
  // tocado. Se a cliente NÃO tem escolha viva e o `sessionStorage` guarda "ela
  // escolheu retirar" para este CEP, este carrinho e esta conta
  // (`retirada-escolhida.ts`), a retirada da lista NOVA entra como escolha da
  // CLIENTE — o objeto fresco, com o preço de agora; o que foi guardado é só o
  // id. Se a retirada sumiu da lista, vale a regra de sempre (a mais barata),
  // com o aviso "A retirada não está mais disponível" e a marca apagada.
  const contaDoClienteRef = useRef(contaDoCliente);
  contaDoClienteRef.current = contaDoCliente;

  const retiradaGuardadaParaEstaCotacao = (): string | null => {
    const cep = cepAdotadoRef.current;
    const assinatura = assinaturaCotadaRef.current;
    if (!cep || assinatura === null) return null;
    return lerRetiradaEscolhida(sessionStorageSeguro(), {
      cep,
      assinatura,
      conta: contaDoClienteRef.current,
    });
  };

  // Grava o fato "a cliente escolheu retirar" agora, para este CEP e este
  // carrinho (também renovada quando a retirada sobrevive a uma recotação com
  // o carrinho diferente).
  const guardarRetiradaEscolhida = (opcao: ShippingOption) => {
    const cep = cepAdotadoRef.current;
    if (!cep) return;
    salvarRetiradaEscolhida(sessionStorageSeguro(), {
      opcaoId: opcao.id,
      cep,
      assinatura: assinaturaCotadaRef.current ?? cartSignature,
      conta: contaDoClienteRef.current,
    });
  };

  // Aplica a escolha resolvida contra uma lista NOVA: a da cliente, se ela
  // ainda está na lista (objeto fresco); senão a mais barata, como escolha
  // automática. Lista sem nada auto-selecionável (só a retirada) derruba a
  // escolha anterior, que é preço de OUTRA cotação. Sem escolha viva da
  // cliente, a retirada guardada no sessionStorage (acima) conta como escolha.
  const aplicarEscolhaContra = (lista: ShippingOption[]) => {
    const anterior = selecaoVivaRef.current;
    const foiEscolhidaPelaCliente = selecaoVivaEhDaCliente();
    let selecionada = anterior;
    let escolhidaPelaCliente = foiEscolhidaPelaCliente;
    let retiradaRestaurada = false;
    let retiradaGuardadaSumiu = false;
    if (!foiEscolhidaPelaCliente) {
      const idGuardado = retiradaGuardadaParaEstaCotacao();
      if (idGuardado !== null) {
        const daLista = lista.find(
          (opcaoAtual) =>
            opcaoAtual.id === idGuardado && ehRetiradaNaLoja(opcaoAtual.id),
        );
        if (daLista) {
          selecionada = daLista;
          escolhidaPelaCliente = true;
          retiradaRestaurada = true;
        } else {
          retiradaGuardadaSumiu = true;
          limparRetiradaEscolhida(sessionStorageSeguro());
        }
      }
    }
    const { opcao, origem } = resolverEscolhaDoFrete(
      selecionada,
      lista,
      escolhidaPelaCliente,
    );
    // Só informa o resultado da seleção existente; não interfere nela.
    if (
      !opcao ||
      origem === "cliente" ||
      lista.some((opcaoAtual) => ehRetiradaNaLoja(opcaoAtual.id))
    ) {
      setAvisarTrocaDaRetirada(false);
    } else if (
      (foiEscolhidaPelaCliente && ehRetiradaNaLoja(anterior?.id)) ||
      retiradaGuardadaSumiu
    ) {
      setAvisarTrocaDaRetirada(true);
    }
    if (origem === "automatica") idTocadoNestaMontagemRef.current = null;
    if (retiradaRestaurada && opcao)
      idTocadoNestaMontagemRef.current = opcao.id;
    if (opcao && origem === "cliente" && ehRetiradaNaLoja(opcao.id)) {
      guardarRetiradaEscolhida(opcao);
    }
    if (opcao) {
      onSelectOption(opcao, origem);
    } else if (selecaoVivaRef.current) {
      onSelectOption(null);
    }
  };

  // Tira a tela da cotação anterior: resposta em voo vira obsoleta (lacre),
  // debounce pendente morre e nada do destino antigo continua clicável.
  // Resposta obsoleta não roda o `finally` (guarda do lacre), então o
  // `loading` é limpo AQUI.
  const invalidarCotacao = () => {
    reqRef.current += 1;
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    setLoading(false);
    setError(null);
    setAviso(null);
    setAvisarTrocaDaRetirada(false);
    setOptions([]);
    setCotouSemOpcoes(false);
    setCotacaoAnunciada(null);
    setOutrasExpandidas(false);
  };

  const calculateShipping = async (cepAlvo: string, skipHaptic = true) => {
    const cleanCep = soDigitosDoCep(cepAlvo);
    if (cleanCep.length !== 8) return;
    const cepFormatado = `${cleanCep.slice(0, 5)}-${cleanCep.slice(5, 8)}`;

    // Esta chamada já cobre o carrinho e o destino correntes — qualquer
    // debounce ainda não disparado passa a ser redundante na melhor hipótese
    // e ERRADO na pior. Nenhum timer sobrevive a uma cotação de verdade.
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    if (!skipHaptic) {
      haptic.light();
    }
    setLoading(true);
    setError(null);
    setAviso(null);

    // Meu número nesta rodada. Comparado contra `reqRef.current` em todo
    // ponto que escreve resultado — se outra chamada mais nova já tirou
    // número, esta aqui é obsoleta e não escreve nada, nem `loading`.
    const meuId = ++reqRef.current;

    const cacheKey = chaveDoCacheDeFrete(cleanCep);
    // O contexto de QUANDO esta cotação saiu: é ele que vai no envelope. Se
    // o contexto mudar no meio, o efeito de contexto dispara outra cotação,
    // o lacre (`reqRef`) aposenta esta, e ela não grava nada.
    const contextoDaCotacao = contextoDaLojaRef.current;

    try {
      // 1. Cache local primeiro. Este acerto não só mostra o preço: ele já
      // SELECIONA a opção logo abaixo, e é ela que vai para o pedido. Por
      // isso a entrada precisa ser do carrinho de agora e estar dentro da
      // validade — ver `cotacaoCacheadaQueAindaServe`. A chave é o CEP (o
      // destino) e o envelope carrega a assinatura do carrinho (os itens).
      const cached = lerDoCache(cacheKey);
      if (cached) {
        try {
          const envelopeCru = JSON.parse(cached) as unknown;
          const opcoesEmCache = cotacaoCacheadaQueAindaServe(
            envelopeCru,
            cartSignature,
            Date.now(),
            contextoDaCotacao,
          );
          if (opcoesEmCache) {
            // R1-2: contexto, assinatura e validade batem, mas isso não
            // basta mais — a lojista pode ter mudado a configuração do
            // frete DEPOIS que esta cotação foi gravada (até 2h atrás).
            // Confirma a revisão antes de confiar no preço. Sem rede
            // (offline), a confirmação não tem como acontecer: cai direto
            // para a cotação de rede abaixo, que vai mostrar o aviso de
            // conexão — em vez de arriscar um preço que a lojista já mudou.
            const revisaoDoCache = (
              envelopeCru as Partial<EnvelopeDeCacheDeFrete>
            ).revisaoConfig;
            // Rede pendurada: sem prazo, a confirmação nunca voltava e a tela
            // girava para sempre. Estourar vira ERRO (com "Tentar de novo"),
            // não "sem mudança" — o `catch` de baixo deixa o erro subir.
            const revisaoAtual = isOffline
              ? null
              : await aguardarComPrazo(
                  buscarRevisaoConfigFrete(),
                  PRAZO_DA_CONSULTA_DO_CHECKOUT_MS,
                  erroDeConsultaSemResposta,
                );
            // Lacre: uma chamada mais nova pode ter começado durante o
            // `await` acima.
            if (meuId !== reqRef.current) return;
            if (cotacaoAindaBateComARevisao(revisaoDoCache, revisaoAtual)) {
              setOptions(opcoesEmCache);
              anunciarOpcoes(opcoesEmCache);
              setCotouSemOpcoes(false);
              assinaturaCotadaRef.current = cartSignature;
              aplicarEscolhaContra(opcoesEmCache);
              onCepValidated?.(cepFormatado);
              setLoading(false);
              gravarNoCache("ikcous_last_shipping_cep", cepFormatado);
              return;
            }
            // Revisão não confere (ou não deu para confirmar): o cache NÃO
            // serve — segue para a cotação de rede abaixo, como se este
            // acerto de cache nunca tivesse existido.
          }
        } catch (e) {
          // O prazo estourado NÃO é cache ilegível: sobe para o erro da tela.
          if (ehConsultaSemResposta(e)) throw e;
          console.error("Error parsing cached shipping options:", e);
        }
      }

      // 2. Fallback to Edge Function request
      if (isOffline) {
        throw new Error(MENSAGEM_SEM_CONEXAO_FRETE);
      }

      // Prazo na espera da tela (rede pendurada não pode deixar o frete
      // girando para sempre). A resposta tardia da tentativa que estourou é
      // ignorada: só o resultado da corrida segue adiante, e o lacre
      // (`reqRef`) já descarta quem não é a rodada mais nova.
      const { data, error: funcError } = await aguardarComPrazo(
        supabase.functions.invoke("calculate-shipping", {
          // `aceitaRetirada`: o sinal de que ESTE app entende a retirada na
          // loja (nunca a auto-seleciona). Sem ele, a edge não a oferece — é
          // o que protege o app 1.5.2 ainda no ar.
          // `contratoCliente: 3` (release 1.5.7): o sinal de que este app
          // entende vários provedores ao mesmo tempo e prazo 0 canônico
          // ("no mesmo dia") — CONTRATO-1.5.7.md §2 e EMENDA R1-4.
          body: {
            cep: cleanCep,
            cart: cart,
            aceitaRetirada: true,
            contratoCliente: 3,
          },
        }),
        PRAZO_DA_COTACAO_DO_FRETE_MS,
        erroDeConsultaSemResposta,
      );

      if (funcError) {
        // Relançado sem embrulho: `mensagemAmigavelErroEdgeFunction`, logo
        // abaixo no `catch`, decide pelo `.name` do próprio erro do SDK —
        // embrulhar aqui perderia esse `.name`.
        throw funcError;
      }
      if (!data || !data.options) {
        throw new Error(MENSAGEM_FALHA_AO_COTAR);
      }

      const calculatedOptions: ShippingOption[] = data.options;
      if (meuId !== reqRef.current) return;
      setOptions(calculatedOptions);
      anunciarOpcoes(calculatedOptions);
      assinaturaCotadaRef.current = cartSignature;
      setCotouSemOpcoes(calculatedOptions.length === 0);
      // Cotação incompleta/parcial (caça 10): a cliente vê a frase e a lista
      // não vai para o navegador — guardar uma falha por 2 h a deixaria sem a
      // transportadora mesmo depois de ela voltar.
      const cotacaoSaiuIncompleta = data.cotacaoIncompleta === true;
      const cotacaoSaiuParcial = data.cotacaoParcial === true;
      // Entrega na cidade ainda não confirmada pela lojista (20261655000000):
      // a edge devolve só a retirada; a frase do 409 diz por que a entrega
      // sumiu. Também fora do cache: ele não guarda o aviso, e a entrega
      // volta assim que a lojista confirma.
      const entregaLocalPendente = data.entregaLocalPendente === true;
      setAviso(
        data.codigo === "sem_cobertura"
          ? data.motivo === "acima_do_limite"
            ? FRASE_ACIMA_DO_LIMITE_COM_RETIRADA
            : FRASE_SEM_COBERTURA_COM_RETIRADA
          : cotacaoSaiuIncompleta
            ? AVISO_COTACAO_INCOMPLETA
            : cotacaoSaiuParcial
              ? AVISO_COTACAO_PARCIAL
              : entregaLocalPendente
                ? FRASE_LOJA_SE_PREPARANDO_PARA_ENTREGAR
                : null,
      );
      // Resposta vazia não preserva a escolha anterior: ela é preço de
      // outra cotação.
      if (calculatedOptions.length === 0) setAvisarTrocaDaRetirada(false);
      if (calculatedOptions.length === 0 && selecaoVivaRef.current) {
        onSelectOption(null);
      }

      // Save to cache — junto com de QUAL carrinho esta cotação é e QUANDO ela
      // foi feita. Sem esses dois campos a leitura acima não tem como recusar
      // uma lista de outro carrinho ou de outro dia.
      const envelope: EnvelopeDeCacheDeFrete = {
        contexto: contextoDaCotacao,
        assinatura: cartSignature,
        gravadoEm: Date.now(),
        opcoes: calculatedOptions,
        // R1-2: a resposta traz a revisão sob a qual ELA foi calculada —
        // sem isto, a próxima leitura deste envelope nunca teria como
        // confirmar que a configuração continua a mesma.
        revisaoConfig:
          typeof data.revisaoConfig === "string" ? data.revisaoConfig : null,
      };
      if (
        !cotacaoSaiuIncompleta &&
        !cotacaoSaiuParcial &&
        !entregaLocalPendente
      ) {
        gravarNoCache(cacheKey, JSON.stringify(envelope));
      } else {
        // A resposta mais nova já está na tela. A cópia completa anterior
        // não pode virar "preço fresco" na conferência do Finalizar.
        removerDoCache(cacheKey);
      }
      gravarNoCache("ikcous_last_shipping_cep", cepFormatado);

      // Auto-select: MENOR PREÇO, não o primeiro da lista (laudo 31/08,
      // menor E). Escolha da CLIENTE com o mesmo id na resposta nova = a
      // mesma escolha, com o objeto FRESCO; escolha automática ou id sumido
      // = a mais barata DESTA lista. A entrada é a seleção VIVA — o clique
      // dado com a cotação em voo não é desfeito. RETIRADA NA LOJA (1.5.3):
      // lista só com a retirada derruba a escolha anterior (nunca é o app
      // quem escolhe a retirada).
      if (calculatedOptions.length > 0) {
        aplicarEscolhaContra(calculatedOptions);
      }
      onCepValidated?.(cepFormatado);
    } catch (err: any) {
      if (meuId !== reqRef.current) return;
      const codigo = await codigoDoErroDeEdgeFunction(err);
      const motivo =
        codigo === "sem_cobertura"
          ? await codigoDoErroDeEdgeFunction(err, "motivo")
          : null;
      if (meuId !== reqRef.current) return;
      console.error("Error calculating shipping:", err);
      const fraseDaLojaSemCep =
        codigo === CODIGO_LOJA_SEM_CEP_DE_ORIGEM
          ? temWhatsappDaLoja
            ? FRASE_LOJA_SEM_FRETE
            : FRASE_LOJA_SEM_FRETE_E_SEM_CONTATO
          : undefined;
      setError(
        fraseDaLojaSemCep ??
          (codigo
            ? FRASE_POR_CODIGO_DA_EDGE.get(
                motivo === "acima_do_limite" ? motivo : codigo,
              )
            : undefined) ??
          mensagemAmigavelErroEdgeFunction(err, {
            mensagensSeguras: [
              MENSAGEM_SEM_CONEXAO_FRETE,
              MENSAGEM_FALHA_AO_COTAR,
              MENSAGEM_CONEXAO_LENTA,
            ],
            mensagemGenerica:
              "Não foi possível calcular o frete agora. Tente novamente em instantes.",
          }),
      );

      // COTAÇÃO QUE FALHA NÃO VIRA PREÇO INVENTADO: nenhuma opção própria é
      // montada nem selecionada. O erro aparece com "Tentar de novo" e o
      // frete fica "a calcular". Trava em
      // tests/front/shipping-calculator-sem-preco-inventado.test.tsx.
      setOptions([]);
      setCotouSemOpcoes(false);
      setCotacaoAnunciada(null);
      setAvisarTrocaDaRetirada(false);
      onSelectOption(null);
    } finally {
      // Uma resposta obsoleta não pode apagar o `loading` de uma requisição
      // mais nova que ainda está em voo.
      if (meuId === reqRef.current) {
        setLoading(false);
      }
    }
  };

  // Assinatura estável do carrinho: muda quando produto, variante, QUANTIDADE
  // OU PREÇO mudam. Itens ordenados por `productId` + `chaveDaLinha` (mesma
  // identidade byte a byte para 0/1 variação e desempate determinístico quando
  // há 2 escolhas separadas), cada um
  // `${productId}:${chaveDaLinha}:${quantity}:${preço vendido}:${1|0 frete grátis
  // do produto}`, juntos por vírgula. Só a TELA usa esta forma (a edge tem o `getCartHash` dela, sem
  // preço, e já invalida o próprio cache pelo valor lido do banco). O preço
  // entra porque o frete grátis e o desconto da transportadora dependem do
  // subtotal: mesmo produto, mesma variação e mesma quantidade com preço
  // novo é outra cotação; a marca entra porque zera o preço da opção
  // (`precoFinalDaOpcao`). Cotação guardada no formato antigo nunca bate
  // (recota uma vez, nunca serve o frete do subtotal velho).
  const cartSignature = useMemo(() => {
    if (cart.length === 0) return "";
    const sorted = [...cart].sort((a, b) => {
      const porProduto = (a.product?.id || "").localeCompare(
        b.product?.id || "",
      );
      if (porProduto !== 0) return porProduto;
      return chaveDaLinha(a).localeCompare(chaveDaLinha(b));
    });
    return sorted
      .map((item) => {
        const preco = item.product
          ? precoVendido(
              item.product,
              item.product.variants?.find((v) => v.id === item.variantId),
            )
          : "";
        return `${item.product?.id}:${chaveDaLinha(item)}:${item.quantity || 1}:${preco}:${item.product?.freeShipping ? 1 : 0}`;
      })
      .join(",");
  }, [cart]);

  // Assinatura já atendida. A montagem NÃO conta como mudança de carrinho:
  // quem cota na montagem é a adoção do destino (efeito abaixo), que pode
  // servir do cache — apagar o cache aqui na montagem obrigava toda volta ao
  // carrinho a bater na transportadora de novo.
  const assinaturaVistaRef = useRef(cartSignature);

  // Reage a QUALQUER mudança do carrinho (produto, variante ou quantidade),
  // com debounce: uma rajada de cliques em "+"/"-" vira UMA cotação. Enquanto
  // o timer espera, o status é "cotando" — o preço na tela é do carrinho
  // anterior e o checkout não fecha com ele.
  useEffect(() => {
    if (assinaturaVistaRef.current === cartSignature) return;
    assinaturaVistaRef.current = cartSignature;
    const alvo = cepAdotadoRef.current;
    if (!alvo) return;
    if (cart.length === 0) {
      invalidarCotacao();
      return;
    }

    // Lacre síncrono: aposenta qualquer cotação em voo antes mesmo de apagar
    // o cache e agendar o debounce — resposta antiga que chegar na janela de
    // 700 ms não derruba o spinner nem sobrescreve o frete.
    reqRef.current += 1;
    // Invalida CEDO (síncrono), não dentro do timer: o cache é indexado pelo
    // CEP e uma cotação que começasse na janela do debounce não pode achar o
    // preço da quantidade anterior.
    removerDoCache(chaveDoCacheDeFrete(alvo));
    setLoading(true);
    setError(null);

    const timer = setTimeout(() => {
      const cepDeAgora = cepAdotadoRef.current;
      if (cepDeAgora) calculateShipping(cepDeAgora, true);
    }, SHIPPING_RECALC_DEBOUNCE_MS);
    debounceTimerRef.current = timer;

    return () => {
      clearTimeout(timer);
      if (debounceTimerRef.current === timer) debounceTimerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cartSignature]);

  // O CONTEXTO DA LOJA mudou (provedor, transportadoras, retirada, endereço —
  // chegou o config real, ou a lojista salvou em outra aba): a lista na tela
  // pode não ser mais a que a edge daria. Recota o destino adotado — o cache
  // v2 recusa o envelope do contexto velho, e a resposta em voo do contexto
  // velho morre no lacre. A montagem não conta (quem cota nela é a adoção
  // do destino).
  const contextoVistoRef = useRef(contextoDaLoja);
  useEffect(() => {
    if (contextoVistoRef.current === contextoDaLoja) return;
    contextoVistoRef.current = contextoDaLoja;
    const alvo = cepAdotadoRef.current;
    if (!alvo || cart.length === 0) return;
    calculateShipping(alvo, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contextoDaLoja]);

  // FORÇAR RECOTAÇÃO (R1-2/R2-8): o checkout, antes de criar o pedido,
  // descobre que a opção escolhida veio de uma cotação com revisão
  // diferente da atual e incrementa esta prop. Remove o cache do destino
  // adotado (senão a leitura de cache do PRÓXIMO `calculateShipping`
  // acharia a MESMA entrada desatualizada) e recota de rede — se o id
  // escolhido sumiu da lista nova, `resolverEscolhaDoFrete` já escolhe a
  // mais barata dela sozinho (só limpa de vez se a lista nova vier vazia).
  const forcarNovaCotacaoVistoRef = useRef(forcarNovaCotacaoEm);
  useEffect(() => {
    if (forcarNovaCotacaoEm === undefined) return;
    if (forcarNovaCotacaoVistoRef.current === forcarNovaCotacaoEm) return;
    forcarNovaCotacaoVistoRef.current = forcarNovaCotacaoEm;
    const alvo = cepAdotadoRef.current;
    if (!alvo || cart.length === 0) return;
    removerDoCache(chaveDoCacheDeFrete(alvo));
    calculateShipping(alvo, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [forcarNovaCotacaoEm]);

  // Resposta atrasada não sobrevive ao desmonte: sem o lacre, a cotação em
  // voo gravava `ikcous_last_shipping_cep` e o cache DEPOIS que o destino
  // já era outro. Zerar o destino adotado faz a remontagem (inclusive a do
  // StrictMode) adotar e cotar de novo, em vez de ficar presa no lacre.
  useEffect(() => {
    return () => {
      reqRef.current += 1;
      cepAdotadoRef.current = null;
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, []);

  // A FONTE DO DESTINO É O ENDEREÇO DE ENTREGA. Destino chegou ou trocou: a
  // cotação anterior cai NA HORA (opções, erro, resposta em voo) e a nova
  // sai sozinha. A escolha da cliente só sobrevive se foi cotada para ESTE
  // mesmo CEP (`cepDaSelecao`) — voltar ao carrinho não desfaz a modalidade;
  // trocar de endereço, sim (a mais barata do destino novo vence). Destino
  // sumiu: nada de preço de endereço que não existe mais.
  useEffect(() => {
    const limpo = soDigitosDoCep(cepDestino);
    const anterior = cepAdotadoRef.current;

    if (limpo.length !== 8) {
      if (anterior === null) return;
      cepAdotadoRef.current = null;
      invalidarCotacao();
      if (selecaoVivaRef.current) {
        selecaoVivaRef.current = null;
        onSelectOption(null);
      }
      return;
    }

    if (anterior === limpo) return;
    cepAdotadoRef.current = limpo;
    invalidarCotacao();

    const selecao = selecaoVivaRef.current;
    const selecaoValeAqui = !!selecao && soDigitosDoCep(cepDaSelecao) === limpo;
    if (selecao && !selecaoValeAqui) {
      // O ref também cai: uma resposta do cache (síncrona, ainda neste
      // tick) não pode "preservar" a modalidade de outro destino.
      selecaoVivaRef.current = null;
      onSelectOption(null);
    }
    if (cart.length === 0) return;
    calculateShipping(limpo, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cepDestino]);

  const tentarDeNovo = () => {
    const alvo = cepAdotadoRef.current;
    if (alvo) calculateShipping(alvo, false);
  };

  // A REDE VOLTOU com "Sem conexão com a internet." na tela: o aviso era
  // verdade quando saiu e deixou de ser — sem isto ele ficava até a cliente
  // tocar em "Tentar de novo". Recota sozinho, UMA vez por volta (só a virada
  // de "sem rede" para "com rede" dispara, nunca o estado) e só se o erro
  // da tela é o da falta de conexão: outro erro (fora da área, transportadora
  // fora do ar) não é desfeito por voltar a internet.
  const semRedeVistoRef = useRef(isOffline);
  useEffect(() => {
    const estavaSemRede = semRedeVistoRef.current;
    semRedeVistoRef.current = isOffline;
    if (!estavaSemRede || isOffline) return;
    if (error !== MENSAGEM_SEM_CONEXAO_FRETE) return;
    const alvo = cepAdotadoRef.current;
    if (!alvo || cart.length === 0) return;
    calculateShipping(alvo, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOffline]);

  const cepLimpo = soDigitosDoCep(cepDestino);
  const destinoValido = cepLimpo.length === 8;
  const anuncioDaCotacao =
    cotacaoAnunciada !== null && cepAdotadoRef.current === cepLimpo
      ? cotacaoAnunciada.entregas > 0
        ? `${cotacaoAnunciada.entregas} ${cotacaoAnunciada.entregas === 1 ? "opção" : "opções"} de entrega para o CEP ${cepLimpo.slice(0, 5)}-${cepLimpo.slice(5)}${cotacaoAnunciada.retirada ? ". Retirada na loja disponível." : ""}`
        : cotacaoAnunciada.retirada
          ? "Retirada na loja disponível."
          : mensagemSemEntrega
      : "";
  // Cotação sem nenhuma opção: a conversa já nasce com o CEP (wa.me com DDI 55
  // para número de 10/11 dígitos, mesmo mecanismo do checkout).
  const combinarEntregaPeloWhatsapp = () => {
    const cep = soDigitosDoCep(cepDestino);
    let fone = limparTelefoneBrasileiro(config.whatsappNumber);
    if (fone.length === 10 || fone.length === 11) fone = `55${fone}`;
    const mensagem = `Olá! Quero combinar a entrega para o CEP ${cep.slice(0, 5)}-${cep.slice(5)}.`;
    abrirWhatsapp(`https://wa.me/${fone}?text=${encodeURIComponent(mensagem)}`);
  };
  // Derivado EM RENDER: no primeiro pintar depois de o destino aparecer,
  // antes de o efeito de adoção rodar, o status já é "cotando" — nunca
  // "pronto" com opções que não são deste destino.
  const status: StatusDaCotacao = !destinoValido
    ? "sem-destino"
    : cart.length === 0
      ? "ocioso"
      : cepAdotadoRef.current !== soDigitosDoCep(cepDestino) || loading
        ? "cotando"
        : error
          ? "erro"
          : options.length > 0 && assinaturaCotadaRef.current === cartSignature
            ? "pronto"
            : cotouSemOpcoes
              ? "vazio"
              : "cotando";

  useEffect(() => {
    onStatusChange?.(status);
  }, [status, onStatusChange]);

  // MODO RESUMO: só cabe resumir quando há UMA opção pronta e ESCOLHIDA —
  // "cotando"/"erro"/"vazio"/"sem-destino"/"ocioso" continuam mostrando o
  // corpo inteiro (a guarda do pedido do dono: nunca esconder erro nem
  // "Tentar de novo"). `detalhesAbertosNoResumo` é o override manual do
  // "Trocar"; volta a `false` sozinho ao escolher uma opção nova (ver o
  // onClick de `renderizarCartaoDeOpcao`).
  const podeMostrarResumoDaOpcao =
    !!modoResumo && status === "pronto" && !!selectedOption;
  const exibindoResumoDaOpcao =
    podeMostrarResumoDaOpcao && !detalhesAbertosNoResumo;

  const cepExibido = destinoValido
    ? `${soDigitosDoCep(cepDestino).slice(0, 5)}-${soDigitosDoCep(cepDestino).slice(5, 8)}`
    : null;
  const apelido = destino?.apelido?.trim();
  const titulo = apelido ? `Entrega para ${apelido}` : "Entrega";
  const resumo =
    destino?.resumo?.trim() || (cepExibido ? `CEP ${cepExibido}` : null);

  // FRETE V3 (T3, 23/09): preço FINAL por CARTÃO. Local recalcula aqui a
  // regra de sempre (`precoFinalDaOpcao`, mesma conta do CartContext);
  // nacional só repassa o que a edge já mandou pronto (contrato §3: o
  // front NUNCA recalcula preço de transportadora).
  const subtotalDoCarrinho = useMemo(
    () =>
      cart.reduce(
        (soma, item) =>
          soma +
          precoVendido(
            item.product,
            item.product.variants?.find((v) => v.id === item.variantId),
          ) *
            item.quantity,
        0,
      ),
    [cart],
  );
  const temItemMarcado = useMemo(
    () => cart.some((item) => item.product.freeShipping),
    [cart],
  );
  const contextoDoPreco = {
    config,
    subtotal: subtotalDoCarrinho,
    temItemMarcado,
  };
  const precoDaEntregaSubstituta =
    avisarTrocaDaRetirada &&
    status === "pronto" &&
    selectedOption &&
    !ehRetiradaNaLoja(selectedOption.id) &&
    !selecaoEscolhidaPelaCliente
      ? precoFinalDaOpcao(selectedOption, contextoDoPreco)
      : null;
  // Alguma opção NACIONAL foi beneficiada (grátis ou desconto) só na "mais
  // barata"? As demais nacionais da lista ganham uma nota dizendo que o
  // benefício não é delas (contrato §5, alcance='mais_barata').
  const algumaNacionalBeneficiadaSoNaMaisBarata = options.some((o) => {
    if (ehModalidadeDaLoja(o.id)) return false;
    const cheio = o.precoCheio;
    const beneficiada = typeof cheio === "number" && cheio > o.price;
    return beneficiada && o.estrategiaNacional?.alcance === "mais_barata";
  });

  // DESTAQUES (release 1.5.7 — CONTRATO-1.5.7.md §6, R1-7, R2-4): a
  // retirada nunca disputa destaque (ela é modalidade da loja, aparece à
  // parte, como sempre); a entrega local participa do ranking igual a
  // qualquer transportadora.
  const opcaoDeRetirada = options.find((o) => ehRetiradaNaLoja(o.id)) ?? null;
  const destaques = destaquesDoFrete(options);
  const cartoesDeDestaque = [
    ...(destaques.maisBarata ? [destaques.maisBarata] : []),
    ...(!destaques.mesmaOferta && destaques.maisRapida
      ? [destaques.maisRapida]
      : []),
  ];
  // Recolhida, a lista de "outras" some — MENOS a opção que a cliente já
  // escolheu: recolher não pode tirar a escolha da vista nem trocá-la
  // (contrato §6).
  const outrasVisiveis = outrasExpandidas
    ? destaques.outras
    : destaques.outras.filter((o) => o.id === selectedOption?.id);

  function selosDoCartao(id: string): string[] {
    const selos: string[] = [];
    // Selo é comparação: com uma entrega só (a retirada não disputa) a opção
    // ganharia de si mesma, e isso não informa nada.
    if (destaques.mesmaOferta && destaques.outras.length === 0) return selos;
    if (destaques.maisBarata?.id === id) selos.push("Mais barata");
    if (destaques.maisRapida?.id === id) selos.push("Mais rápida");
    return selos;
  }

  function renderizarCartaoDeOpcao(option: ShippingOption) {
    const isSelected = selectedOption?.id === option.id;
    // CHECKOUT (modoResumo, redesenho de 22/10/2026): marca NEUTRA — a opção
    // marcada ganha borda forte + bolinha escura com check, nunca o fundo da
    // cor da marca. Legibilidade (apoio de 11px/zinc-600, "Grátis" em
    // emerald-700) vale para os DOIS desenhos; o carrinho (sem `modoResumo`)
    // só mantém a opção marcada com a cor da marca.
    const neutro = !!modoResumo;
    const comCorDaMarca = isSelected && !neutro;
    const tamanhoApoio = "text-[11px]";
    const corApoio = comCorDaMarca
      ? "text-primary-foreground"
      : "text-zinc-500";
    const corFraca = comCorDaMarca
      ? "text-primary-foreground"
      : "text-zinc-600";
    const corDoAviso = comCorDaMarca
      ? "text-primary-foreground"
      : "text-zinc-600";
    // Marcada com a cor da marca (carrinho), o fundo é escuro: emerald-700 ali
    // cairia a 3,2:1; vale o mesmo texto claro dos demais apoios do cartão.
    const verdeDoPreco = comCorDaMarca
      ? "text-primary-foreground"
      : "text-emerald-700";
    // RETIRADA NA LOJA (release 1.5.3): sem prazo de entrega (não
    // há entrega) e sem "pronto agora" — o endereço REAL da loja
    // que a edge mandou e o aviso neutro de esperar a loja.
    const retirada = ehRetiradaNaLoja(option.id);
    const selos = retirada ? [] : selosDoCartao(option.id);
    // NOME E LOGO (pedido do dono, 23/09/2026): título limpo SEM repetir
    // transportadora/serviço no subtítulo ("Loggi Express", não "Loggi —
    // Express" + "Loggi — Express · via Melhor Envio"); logo oficial da
    // transportadora REAL à esquerda e, menor, o do agregador no "via".
    // Só exibição — o objeto `option` segue intacto para o pedido.
    const marca = retirada ? null : marcaDoFrete(option);
    const titulo = marca?.titulo || option.name;

    // Preço FINAL desta modalidade, e o que exibir em volta dele. Cada
    // cartão decide sozinho — nunca mais um "isFree" carimbado em TODA a
    // lista pela regra de outra modalidade (o bug da onda D-1/T2).
    const precoFinal = precoFinalDaOpcao(option, contextoDoPreco);
    const gratisDesteCartao = !retirada && precoFinal === 0;
    const nacional = !ehModalidadeDaLoja(option.id);
    const precoCheio = nacional ? option.precoCheio : undefined;
    const temDescontoNaoGratis =
      !gratisDesteCartao &&
      typeof precoCheio === "number" &&
      precoCheio > precoFinal;
    // Esta opção é nacional, NÃO foi beneficiada, e alguma outra da lista
    // foi — a nota "vale só na mais barata" explica por que ESTA aqui
    // continua no preço cheio.
    const naoBeneficiadaComAvisoDeAlcance =
      nacional &&
      !gratisDesteCartao &&
      !temDescontoNaoGratis &&
      algumaNacionalBeneficiadaSoNaMaisBarata;

    return (
      <button
        key={option.id}
        type="button"
        // Laudo de acessibilidade 05/09, A1 (ALTA): a escolha é
        // anunciada por `aria-pressed`.
        aria-pressed={isSelected}
        // Pedido em envio: a escolha de agora não vale mais para o pedido
        // que já está saindo — ver a prop `bloqueado`.
        disabled={bloqueado}
        aria-disabled={bloqueado || undefined}
        onClick={() => {
          if (bloqueado) return;
          haptic.light();
          selecaoVivaRef.current = option;
          idTocadoNestaMontagemRef.current = option.id;
          escolhaDaClienteViaPropRef.current =
            escolhaDaClienteViaPropRef.current === undefined ? undefined : true;
          setAvisarTrocaDaRetirada(false);
          // A escolha da cliente é a única que vai para o sessionStorage — e
          // só se for a retirada; qualquer outra opção apaga a marca.
          if (ehRetiradaNaLoja(option.id)) guardarRetiradaEscolhida(option);
          else limparRetiradaEscolhida(sessionStorageSeguro());
          onSelectOption(option, "cliente");
          // MODO RESUMO: escolher uma opção na lista aberta volta ao
          // resumo compacto, já com a nova opção — a pessoa não precisa
          // recolher manualmente depois de decidir.
          if (modoResumo) {
            focarTrocarRef.current = detalhesAbertosNoResumo;
            setDetalhesAbertosNoResumo(false);
          }
        }}
        className={`flex w-full select-none items-center justify-between rounded-2xl p-3 text-left transition-all duration-200 disabled:cursor-not-allowed disabled:opacity-60 ${
          neutro
            ? isSelected
              ? "border-2 border-solid border-zinc-900 bg-white text-zinc-900"
              : "border-2 border-solid border-zinc-200 bg-white text-zinc-800 hover:border-zinc-300"
            : isSelected
              ? "border border-primary bg-primary text-primary-foreground shadow-md shadow-black/10"
              : "border border-zinc-100 bg-white text-zinc-800 hover:border-zinc-200"
        }`}
      >
        <div className="flex min-w-0 items-center gap-3">
          {marca?.transportadora ? (
            <span className="relative shrink-0">
              <LogoDaTransportadora
                slug={marca.transportadora.slug}
                nome={marca.transportadora.nome}
                tamanho={28}
                className="w-12 border border-zinc-100"
              />
              {comCorDaMarca && (
                <span className="absolute -right-1.5 -top-1.5 flex size-4 items-center justify-center rounded-full bg-white text-primary-legivel shadow-sm">
                  <Check className="size-3" aria-hidden="true" />
                </span>
              )}
            </span>
          ) : (
            <div
              className={`flex items-center justify-center transition-colors ${
                neutro
                  ? "size-9 shrink-0 rounded-xl bg-zinc-100 text-zinc-700"
                  : `size-7 rounded-lg border ${
                      isSelected
                        ? "border-white/20 bg-white/20 text-primary-foreground"
                        : "border-zinc-100 bg-zinc-50 text-zinc-500"
                    }`
              }`}
            >
              {comCorDaMarca ? (
                <Check className="size-4" />
              ) : retirada ? (
                <Store className="size-4" />
              ) : (
                <Truck className="size-4" />
              )}
            </div>
          )}
          <div className="min-w-0">
            {selos.length > 0 && (
              <div className="mb-0.5 flex flex-wrap gap-1">
                {selos.map((selo) => (
                  <span
                    key={selo}
                    className={`rounded-full px-1.5 py-0.5 text-[8px] font-black uppercase tracking-wide ${
                      comCorDaMarca
                        ? "bg-white/20 text-primary-foreground"
                        : "bg-emerald-100 text-emerald-700"
                    }`}
                  >
                    {selo}
                  </span>
                ))}
              </div>
            )}
            <span
              className={`block font-bold leading-snug ${
                neutro ? "text-sm" : "text-[11px]"
              }`}
            >
              {titulo}
            </span>
            {/* Subtítulo SÓ quando acrescenta (Correios · PAC atrás de
                "Entrega econômica"); o "via" é selo à parte, com o logo do
                agregador — nunca a transportadora de novo. */}
            {(marca?.subtitulo || marca?.agregador) && (
              <span
                className={`mt-0.5 flex flex-wrap items-center gap-x-1.5 leading-snug ${tamanhoApoio} ${corApoio}`}
              >
                {marca.subtitulo && <span>{marca.subtitulo}</span>}
                {marca.subtitulo && marca.agregador && (
                  <span aria-hidden="true">·</span>
                )}
                {marca.agregador && (
                  <SeloDoAgregador
                    slug={marca.agregador.slug}
                    nome={marca.agregador.nome}
                    className={`${tamanhoApoio} ${corApoio}`}
                  />
                )}
              </span>
            )}
            {retirada ? (
              <>
                {option.pickupAddress && (
                  <span
                    className={`mt-0.5 block text-[11px] leading-snug ${corApoio}`}
                  >
                    Retire em: {option.pickupAddress}
                  </span>
                )}
                <span
                  className={`mt-0.5 block text-xs leading-snug ${corDoAviso}`}
                >
                  Aguarde a confirmação da loja para retirar
                </span>
              </>
            ) : (
              <span
                className={`mt-0.5 block text-xs leading-tight lg:leading-none ${corDoAviso}`}
              >
                {/* `leading-tight` no celular (27/11/2026): em 320 px com fonte
                    em 130% o prazo quebra em até 3 linhas, e o `leading-none`
                    encostava uma na outra. No computador fica como era. */}
                {prazoDaOpcao(option)}
              </span>
            )}
            {/* Contrato §5: a mesma nota vale para toda nacional NÃO
                beneficiada, ao lado de outra que foi -- explica por que
                esta continua no preço cheio, em vez de a cliente achar que
                é um erro. */}
            {naoBeneficiadaComAvisoDeAlcance && (
              <span
                className={`mt-0.5 block leading-snug ${tamanhoApoio} ${corFraca}`}
              >
                O benefício da loja vale só na opção mais barata.
              </span>
            )}
          </div>
        </div>

        <div className="ml-2 flex shrink-0 flex-col items-end justify-center text-right">
          {retirada ? (
            <span
              className={`text-xs font-black uppercase tracking-wider ${verdeDoPreco}`}
            >
              Grátis
            </span>
          ) : gratisDesteCartao ? (
            <div className="flex items-center gap-1">
              <Sparkles
                className={`size-3 ${
                  comCorDaMarca
                    ? "fill-primary-foreground/20 text-primary-foreground"
                    : "fill-emerald-700/20 text-emerald-700"
                }`}
              />
              <span
                className={`text-xs font-black uppercase tracking-wider ${verdeDoPreco}`}
              >
                GRÁTIS
              </span>
            </div>
          ) : temDescontoNaoGratis ? (
            <div className="flex flex-col items-end">
              <span
                className={`font-semibold leading-none line-through ${tamanhoApoio} ${corFraca}`}
              >
                {formatCurrency(precoCheio as number)}
              </span>
              <span className="text-xs font-black tracking-tight">
                {formatCurrency(precoFinal)}
              </span>
              <span
                className={`font-black uppercase tracking-wide ${
                  neutro ? "text-[11px]" : "text-[8px]"
                } ${
                  comCorDaMarca
                    ? "text-primary-foreground"
                    : neutro
                      ? "text-emerald-700"
                      : "text-emerald-600"
                }`}
              >
                Desconto da loja
              </span>
            </div>
          ) : (
            <span className="text-xs font-black tracking-tight">
              {formatCurrency(precoFinal)}
            </span>
          )}
        </div>
        {neutro &&
          (isSelected ? (
            <span
              data-testid="selo-de-escolhida"
              role="img"
              aria-label="Escolhida"
              className="ml-3 flex size-6 shrink-0 items-center justify-center rounded-full bg-zinc-900 text-white"
            >
              <Check aria-hidden="true" className="size-3.5" strokeWidth={3} />
            </span>
          ) : (
            <span
              data-testid="bolinha-vazia"
              aria-hidden="true"
              className="ml-3 size-6 shrink-0 rounded-full border-2 border-zinc-500"
            />
          ))}
      </button>
    );
  }

  // MODO RESUMO: uma linha compacta com a opção JÁ escolhida — logo/nome
  // limpo, "via <agregador>", prazo, preço e o botão "Trocar" (abre a
  // lista completa, exatamente o corpo de sempre). Mesma composição visual
  // de `renderizarCartaoDeOpcao`, sem o clique de seleção nem o destaque
  // "Mais barata"/"Mais rápida" — aqui já não há lista para destacar
  // dentro dela.
  function renderizarResumoDaOpcao() {
    if (!selectedOption) return null;
    const option = selectedOption;
    const retirada = ehRetiradaNaLoja(option.id);
    const marca = retirada ? null : marcaDoFrete(option);
    const tituloDaOpcao = marca?.titulo || option.name;
    // Mesma régua do cartão (`renderizarCartaoDeOpcao`): preço FINAL da
    // modalidade por `precoFinalDaOpcao` (FRETE V3) — nunca um "isFree"
    // global.
    const precoExibido = precoFinalDaOpcao(option, contextoDoPreco);

    return (
      <div
        data-testid="opcao-de-frete-escolhida"
        className="flex items-center gap-3 rounded-2xl border-2 border-zinc-900 bg-white p-3"
      >
        {marca?.transportadora ? (
          <LogoDaTransportadora
            slug={marca.transportadora.slug}
            nome={marca.transportadora.nome}
            tamanho={28}
            className="w-12 shrink-0 border border-zinc-100"
          />
        ) : (
          <QuadradinhoDoIcone grande>
            {retirada ? (
              <Store className="size-5" />
            ) : (
              <Truck className="size-5" />
            )}
          </QuadradinhoDoIcone>
        )}
        <div className="min-w-0 flex-1">
          <span className="block text-sm font-bold leading-snug text-zinc-900">
            {tituloDaOpcao}
          </span>
          {(marca?.subtitulo || marca?.agregador) && (
            <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] leading-snug text-zinc-600">
              {marca?.subtitulo && <span>{marca.subtitulo}</span>}
              {marca?.subtitulo && marca?.agregador && (
                <span aria-hidden="true">·</span>
              )}
              {marca?.agregador && (
                <SeloDoAgregador
                  slug={marca.agregador.slug}
                  nome={marca.agregador.nome}
                  className="text-[11px] text-zinc-600"
                />
              )}
            </span>
          )}
          {retirada && option.pickupAddress && (
            <span className="mt-0.5 block text-[11px] leading-snug text-zinc-600">
              Retire em: {option.pickupAddress}
            </span>
          )}
          <span className="mt-0.5 block text-[11px] leading-snug text-zinc-600">
            {retirada
              ? "Aguarde a confirmação da loja para retirar"
              : prazoDaOpcao(option)}
          </span>
        </div>
        {retirada || precoExibido === 0 ? (
          <span className="shrink-0 text-xs font-black uppercase tracking-wider text-emerald-700">
            Grátis
          </span>
        ) : (
          <span className="shrink-0 text-sm font-black tracking-tight text-zinc-900">
            {formatCurrency(precoExibido)}
          </span>
        )}
        <span
          data-testid="selo-de-escolhida"
          role="img"
          aria-label="Escolhida"
          className="flex size-6 shrink-0 items-center justify-center rounded-full bg-zinc-900 text-white"
        >
          <Check aria-hidden="true" className="size-3.5" strokeWidth={3} />
        </span>
      </div>
    );
  }

  function renderizarAvisoOuErro() {
    if (!destinoValido || !(error ?? aviso)) return null;
    return (
      <>
        <div className="flex items-start justify-between gap-2 rounded-2xl border border-amber-100 bg-amber-50 p-2.5 text-[11px] font-medium text-amber-800">
          {/* Laudo de acessibilidade 05/09, M1: `role="alert"` fala na hora
              — só a frase; o botão fica fora do que é anunciado. */}
          <div role="alert" className="flex items-start gap-1.5">
            <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-amber-600" />
            <span>{erroExibido ?? aviso}</span>
          </div>
          {!FRASES_DEFINITIVAS.has(error ?? aviso ?? "") && (
            <button
              type="button"
              onClick={tentarDeNovo}
              disabled={loading || bloqueado}
              className={`flex ${modoResumo ? "min-h-10" : "min-h-11"} shrink-0 select-none items-center gap-1 rounded-xl bg-white px-3 py-1.5 text-[10px] font-black uppercase tracking-wider text-amber-800 shadow-sm disabled:opacity-40`}
            >
              <RefreshCw className="size-3" />
              Tentar de novo
            </button>
          )}
        </div>
        {(error ?? aviso) === FRASE_LOJA_SE_PREPARANDO_PARA_ENTREGAR &&
          temWhatsappDaLoja && (
            <BotaoWhatsapp onClick={combinarEntregaPeloWhatsapp}>
              Combinar entrega pelo WhatsApp
            </BotaoWhatsapp>
          )}
      </>
    );
  }

  return (
    <section
      aria-label="Entrega e frete"
      className={
        modoResumo
          ? "w-full space-y-3 rounded-2xl border border-zinc-100/80 bg-white p-4 shadow-sm"
          : "w-full space-y-3 rounded-3xl border border-zinc-100 bg-zinc-50/50 p-4"
      }
    >
      {modoResumo ? (
        <>
          {/* CHECKOUT (redesenho de 22/10/2026): título em texto normal, "Trocar"
              discreto no cabeçalho (só com a opção já escolhida) e o destino
              numa linha de apoio — o mesmo texto de sempre, só mais quieto. */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2">
              <QuadradinhoDoIcone>
                <Truck className="size-4" />
              </QuadradinhoDoIcone>
              <h2 className="text-base font-semibold text-zinc-900">
                Entrega e frete
              </h2>
            </div>
            {exibindoResumoDaOpcao ? (
              // Alvo ≥44px (laudo de acessibilidade — toque confiável no
              // celular): `min-h-11` = 44px na escala do Tailwind deste
              // projeto.
              <button
                type="button"
                ref={(el) => {
                  if (el && focarTrocarRef.current) {
                    focarTrocarRef.current = false;
                    el.focus();
                  }
                }}
                disabled={bloqueado}
                aria-disabled={bloqueado || undefined}
                onClick={() => {
                  if (bloqueado) return;
                  haptic.light();
                  setDetalhesAbertosNoResumo(true);
                }}
                className="min-h-11 min-w-11 shrink-0 rounded-xl bg-zinc-100 px-3 text-sm font-semibold text-zinc-700 transition-colors hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-zinc-100"
              >
                Trocar
              </button>
            ) : (
              acaoDoEndereco && <div className="shrink-0">{acaoDoEndereco}</div>
            )}
          </div>
          {destinoValido && resumo && (
            <p className="break-words text-sm leading-snug text-zinc-600">
              <span className="font-semibold text-zinc-800">{titulo}</span>
              {" · "}
              {resumo}
            </p>
          )}
        </>
      ) : (
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-2">
            <MapPin className="mt-0.5 size-4 shrink-0 text-zinc-500" />
            <div className="min-w-0">
              <span className="block break-words text-[11px] font-black uppercase tracking-wider text-zinc-700">
                {titulo}
              </span>
              {destinoValido && resumo && (
                <span className="mt-0.5 block break-words text-[11px] font-medium leading-snug text-zinc-500">
                  {resumo}
                </span>
              )}
            </div>
          </div>
          {acaoDoEndereco && <div className="shrink-0">{acaoDoEndereco}</div>}
        </div>
      )}

      {precoDaEntregaSubstituta !== null && (
        <p
          role="alert"
          className="rounded-2xl border border-amber-100 bg-amber-50 p-2.5 text-sm font-medium text-amber-800"
        >
          {`A retirada não está mais disponível. ${
            precoDaEntregaSubstituta === 0
              ? "Selecionamos entrega sem custo."
              : `Selecionamos entrega por ${formatCurrency(precoDaEntregaSubstituta)}.`
          } Confira o novo total antes de finalizar.`}
        </p>
      )}

      {exibindoResumoDaOpcao ? (
        <>
          {renderizarAvisoOuErro()}
          {renderizarResumoDaOpcao()}
        </>
      ) : (
        <>
          {!destinoValido && (
            <div className="flex items-start gap-1.5 rounded-2xl border border-zinc-100 bg-white p-2.5 text-[11px] font-medium text-zinc-600">
              <Truck className="mt-0.5 size-3.5 shrink-0 text-zinc-400" />
              <span>{mensagemSemDestino}</span>
            </div>
          )}

          {destinoValido && loading && (
            // Laudo de acessibilidade 05/09: estado de espera anunciado sem
            // roubar o foco.
            <div
              role="status"
              className="flex items-center gap-2 text-[11px] font-semibold text-zinc-500"
            >
              <span className="size-3 animate-spin rounded-full border-2 border-zinc-200 border-t-primary" />
              Calculando frete e prazo...
            </div>
          )}

          {/* FRETE V3 (T3, 23/09): a supressão por "isFree" GLOBAL morreu com
              ele — toda modalidade grátis (local, `free-shipping-promo`, ou
              nacional já a R$ 0) chega como uma OPÇÃO de verdade na lista
              (`options.length > 0`), nunca como lista vazia. Sem essa
              modalidade "escondendo" o erro, ele volta a aparecer sempre que
              houver — o que é o correto: se a cotação falhou, a cliente
              precisa saber, mesmo que outra modalidade (local) já esteja OK. */}
          {renderizarAvisoOuErro()}

          {/* Lista de opções. SEM animação de saída de propósito: trocar de
              endereço invalida a cotação na hora, e uma saída animada deixava as
              opções do destino ANTERIOR na tela — e clicáveis — durante o fade. */}
          {destinoValido && options.length > 0 && (
            <motion.div
              ref={listaDeOpcoesRef}
              initial={{ opacity: 0, y: -5 }}
              animate={{ opacity: 1, y: 0 }}
              className="space-y-2"
            >
              {opcaoDeRetirada && renderizarCartaoDeOpcao(opcaoDeRetirada)}
              {cartoesDeDestaque.map(renderizarCartaoDeOpcao)}
              {/* "+ Ver outras opções" — discreto de propósito (o pedido do
                  dono): não compete visualmente com os cartões de destaque.
                  Só aparece quando existe algo além dos destaques/retirada.
                  Recolher não troca a escolha (a opção escolhida continua
                  visível em `outrasVisiveis` mesmo fechada). */}
              {destaques.outras.length > 0 && (
                <button
                  type="button"
                  aria-expanded={outrasExpandidas}
                  aria-controls={idDasOutrasOpcoes}
                  onClick={() => setOutrasExpandidas((v) => !v)}
                  className={
                    modoResumo
                      ? "min-h-11 w-full select-none py-2 text-center text-xs font-semibold text-zinc-600 underline-offset-2 hover:text-zinc-900 hover:underline"
                      : "w-full select-none py-1 text-center text-[10px] font-semibold text-zinc-600 underline-offset-2 hover:text-zinc-900 hover:underline md:flex md:min-h-11 md:items-center md:justify-center"
                  }
                >
                  {outrasExpandidas
                    ? "Ver menos opções"
                    : `+ Ver outras opções (${destaques.outras.length})`}
                </button>
              )}
              {destaques.outras.length > 0 && (
                <div
                  id={idDasOutrasOpcoes}
                  hidden={outrasVisiveis.length === 0}
                  className="space-y-2"
                >
                  {outrasVisiveis.map(renderizarCartaoDeOpcao)}
                </div>
              )}
            </motion.div>
          )}

          {/* Sem opção de entrega, a calculadora informa isso — nunca silêncio
              nem preço inventado. FRETE V3 (T3, 23/09): a supressão por
              "isFree" GLOBAL saiu daqui pelo mesmo motivo do bloco de erro
              acima. */}
          {destinoValido &&
            cotouSemOpcoes &&
            !loading &&
            !error &&
            options.length === 0 && (
              <div className="space-y-2">
                <div className="flex items-start gap-1.5 rounded-2xl border border-zinc-100 bg-white p-2.5 text-[11px] font-medium text-zinc-500">
                  <Truck className="mt-0.5 size-3.5 shrink-0 text-zinc-400" />
                  <span>{mensagemSemEntrega}</span>
                </div>
                {/* "Combine com a loja" precisa de um jeito de combinar: com
                    WhatsApp cadastrado (mesma régua do checkout), o botão abre
                    a conversa com o CEP dela. Só contato — não libera
                    finalizar sem frete. */}
                {temWhatsappDaLoja && (
                  <BotaoWhatsapp onClick={combinarEntregaPeloWhatsapp}>
                    Combinar entrega pelo WhatsApp
                  </BotaoWhatsapp>
                )}
              </div>
            )}
        </>
      )}
      <p role="status" className="sr-only !m-0">
        {anuncioDaCotacao}
      </p>
    </section>
  );
}
