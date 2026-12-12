import { useStore } from "@/contexts/StoreContext";
import { clearAnalyticsCache } from "@/hooks/useAnalytics";
import { useAuth } from "@/hooks/useAuth";
import { marcarOperacaoSensivel } from "@/lib/atualizacao/operacao-sensivel";
import {
  MOTIVO_REGRA_DO_PRODUTO,
  MOTIVO_SEM_BASE_DOS_CAMPOS,
  baseDosCamposEditados,
  camposDaEdicao,
  camposEmConflito,
  mensagemDoConflitoDaEdicao,
  motivoPorCampos,
} from "@/lib/conflito-da-edicao-offline";
import {
  caminhoDaCopia,
  caminhoDaCopiaSemMarca,
  caminhoDaImagemDoProduto,
} from "@/lib/copiar-imagem-para-duplicacao";
import { mensagemDeErroDeSessaoDoPainel } from "@/lib/erro-de-sessao-do-painel";
import { extensaoDaFoto } from "@/lib/extensao-da-foto";
import {
  CHAVE_BASE_DA_FILA_DE_PRODUTOS,
  chaveDoUsuario,
  migrarFilaLegada,
  separarItensVencidos,
} from "@/lib/fila-offline-por-usuario";
import {
  type OpcoesDoEnvioDeFoto,
  gravarFotoComPiramide,
} from "@/lib/gravar-foto-com-piramide";
import { projetoDaFotoTransforma } from "@/lib/imageUrl";
import { arquivoJpegSemExif } from "@/lib/jpeg-sem-exif";
import { LIMIAR_PADRAO_DE_ESTOQUE } from "@/lib/limiar-de-estoque";
import { mapProductFromDB } from "@/lib/mappers";
import { nomeDaLoja } from "@/lib/nome-da-loja";
import { marcaDe, nomesDasCopias } from "@/lib/piramide-da-foto-nomes";
import {
  MENSAGEM_PRODUTO_DUPLICAR_SEM_RESPOSTA,
  MENSAGEM_PRODUTO_EDICAO_SEM_RESPOSTA,
  MENSAGEM_PRODUTO_EXCLUSAO_SEM_RESPOSTA,
  MENSAGEM_PRODUTO_LEITURA_SEM_RESPOSTA,
  MENSAGEM_PRODUTO_NOVO_GRADE_SEM_RESPOSTA,
  MENSAGEM_PRODUTO_NOVO_SEM_RESPOSTA,
  PRAZO_DA_CONSULTA_DO_PAINEL_MS,
  PRAZO_DE_CONFERIR_O_SKU_MS,
  PRAZO_DE_COPIAR_A_FOTO_PARA_DUPLICAR_MS,
  PRAZO_DE_GRAVAR_O_PRODUTO_MS,
  PRAZO_DE_LER_O_PRODUTO_MS,
  PRAZO_DO_QUE_SOBRA_APOS_GRAVAR_O_PRODUTO_MS,
  aguardarComPrazo,
  ehConsultaSemResposta,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import {
  criarRecuoDaFila,
  falhasPassageirasDaFila,
} from "@/lib/recuo-da-fila-offline";
import { converterHeicParaJpeg, ehHeic } from "@/lib/recusa-de-foto";
import { redimensionarImagem } from "@/lib/redimensiona-imagem";
import {
  criarReligadorDaFila,
  paradasPelaRede,
} from "@/lib/religar-fila-offline";
import { sessaoAindaEhDoDono } from "@/lib/sessao-ainda-e-do-dono";
import { supabase } from "@/lib/supabase";
import { ehTempoEsgotadoDoBanco } from "@/lib/tempo-esgotado-do-banco";
import { textoSemControlesDeDirecao } from "@/lib/texto-sem-controles-de-direcao";
import {
  PRAZO_DA_TRAVA_DA_FILA_MS,
  comTravaEntreAbas,
} from "@/lib/trava-entre-abas";
import { gerarUuidV4 } from "@/lib/uuid-v4";
import type { Product, ProductVariant } from "@/types";
import type { Database } from "@/types/database.types";
import {
  lerGeracaoDosCachesDeAdmin,
  registrarLimpadorDeCachesDeAdmin,
} from "@/utils/admin-cache-generation";
import { produtoSemCustoEmEstoque } from "@/utils/produtos-sem-custo";
import { TruthGate } from "@/utils/truth_gate";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

/**
 * Laudo 0109 (A2): DUPLICAR produto copia cada imagem do storage para um
 * arquivo próprio da cópia — reusar as URLs do original fazia a exclusão
 * futura de uma das partes levar o arquivo da outra para backup/ e as
 * fotos do sobrevivente sumirem. URL sem arquivo nosso atrás (placeholder,
 * domínio externo) volta como está. Falha de cópia LANÇA: o chamador
 * (`confirmDuplicate`) tem catch com toast — melhor não duplicar do que
 * nascer compartilhando arquivo de novo em silêncio.
 *
 * Cobertura da outra ponta (exclusão): `backupStorageFile`, logo abaixo,
 * passou de `.move()` para `.copy()` pelo mesmo motivo — URLs legadas
 * compartilhadas.
 */
export async function copiarImagemParaDuplicacao(url: string): Promise<string> {
  const caminho = caminhoDaImagemDoProduto(url);
  if (!caminho) return url;

  const desmarcar = marcarOperacaoSensivel("copia-de-imagem-do-produto");
  try {
    // Com prazo: rede "pendurada" prendia o diálogo de duplicar em "Duplicando…".
    // Estourou: o erro é o de "sem resposta" (a tela solta o diálogo e manda
    // conferir a lista); a cópia do arquivo pode ter terminado no servidor.
    const copiarComPrazo = (de: string, para: string) =>
      aguardarComPrazo(
        Promise.resolve(supabase.storage.from("products").copy(de, para)),
        PRAZO_DE_COPIAR_A_FOTO_PARA_DUPLICAR_MS,
        () => erroDeConsultaSemResposta(MENSAGEM_PRODUTO_DUPLICAR_SEM_RESPOSTA),
      );

    // Foto MARCADA (pirâmide de cópias): as 3 cópias reduzidas são copiadas
    // ANTES, e a original marcada por último -- nunca nasce endereço marcado
    // sem as cópias. Na dúvida (URL que não é, sem sombra de dúvida, uma foto
    // marcada desta loja), a cópia de sempre, sem marca.
    let novoCaminho = caminhoDaCopiaSemMarca(caminho);
    let copiasNovas: string[] = [];
    // Loja que transforma (o `/render/` vence a marca): a cópia de sempre.
    const copiasDaOrigem =
      marcaDe(url) && !projetoDaFotoTransforma(url)
        ? nomesDasCopias(caminho)
        : null;
    if (copiasDaOrigem) {
      const marcado = caminhoDaCopia(caminho);
      const destinos = nomesDasCopias(marcado);
      if (destinos) {
        const resultados = await Promise.allSettled(
          copiasDaOrigem.map((de, i) =>
            copiarComPrazo(de, destinos.at(i) ?? ""),
          ),
        );
        const semResposta = resultados.find(
          (r) => r.status === "rejected" && ehConsultaSemResposta(r.reason),
        );
        if (
          resultados.every((r) => r.status === "fulfilled" && !r.value.error)
        ) {
          novoCaminho = marcado;
          copiasNovas = destinos;
        } else {
          // Cópia que falhou: as já copiadas saem (sem esperar -- a rede pode
          // estar pendurada) e a original segue SEM marca, como sempre.
          apagarCopiasDaDuplicacao(destinos);
          if (semResposta?.status === "rejected") throw semResposta.reason;
        }
      }
    }

    let error: { message: string } | null;
    try {
      ({ error } = await copiarComPrazo(caminho, novoCaminho));
    } catch (erro) {
      if (copiasNovas.length > 0) apagarCopiasDaDuplicacao(copiasNovas);
      throw erro;
    }
    if (error) {
      if (copiasNovas.length > 0) apagarCopiasDaDuplicacao(copiasNovas);
      throw new Error(
        `Não foi possível copiar a imagem do produto no storage: ${error.message}`,
      );
    }
    const {
      data: { publicUrl },
    } = supabase.storage.from("products").getPublicUrl(novoCaminho);
    return publicUrl;
  } finally {
    desmarcar();
  }
}

/** Melhor esforço, sem esperar: apaga as cópias reduzidas de uma duplicação
 * que não chegou à original marcada. */
function apagarCopiasDaDuplicacao(caminhos: string[]): void {
  Promise.resolve()
    .then(() => supabase.storage.from("products").remove(caminhos))
    .catch((erro) =>
      console.warn("[useProducts] cópias da duplicação não apagadas:", erro),
    );
}

async function callRpcWithRetry<T>(
  fn: () => Promise<{ data: T | null; error: any }>,
  retries = 3,
  delay = 500,
): Promise<{ data: T | null; error: any }> {
  let lastError: any = null;
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fn();
      if (!res.error) {
        return res;
      }
      lastError = res.error;

      if (lastError.message?.includes("JWT") || lastError.status === 401) {
        const {
          data: { session },
        } = await supabase.auth.refreshSession();
        if (session) {
          const retryRes = await fn();
          if (!retryRes.error) return retryRes;
          lastError = retryRes.error;
        }
      }

      // Banco que cortou a consulta por tempo: repetir só piora loja grande.
      if (ehTempoEsgotadoDoBanco(lastError)) break;

      if (
        i < retries &&
        (!lastError.status ||
          lastError.status >= 500 ||
          lastError.status === 408)
      ) {
        await new Promise((resolve) => setTimeout(resolve, delay * 2 ** i));
      } else {
        break;
      }
    } catch (err: any) {
      lastError = err;
      if (ehTempoEsgotadoDoBanco(err)) break;
      if (i < retries) {
        await new Promise((resolve) => setTimeout(resolve, delay * 2 ** i));
      } else {
        break;
      }
    }
  }
  return { data: null, error: lastError };
}

// Memory cache for Admin Products (SWR Pattern)
let cachedAdminProducts: Product[] | null = null;
let cachedAdminProductsTotal = 0;
// Página e tamanho de página que a cópia acima representa: sem rede, só quem
// pede ESSA página recebe a cópia (outra página mostraria os mesmos produtos
// com o rótulo trocado).
let cachedAdminProductsPagina = -1;
let cachedAdminProductsTamanho = -1;
// Sobe a cada gravação que mexe na lista (pausar, editar, excluir...). Uma
// leitura que saiu antes dela pode chegar depois e desfaria o que foi gravado:
// ao aplicar, `loadProducts` compara com o valor de quando partiu.
let versaoDaLista = 0;

registrarLimpadorDeCachesDeAdmin(() => {
  cachedAdminProducts = null;
  cachedAdminProductsTotal = 0;
  cachedAdminProductsPagina = -1;
  cachedAdminProductsTamanho = -1;
});

const COLUNAS_DO_PRODUTO_EXCLUIDO = "id, deleted_at, imagem_urls, imagem_url";
type ProdutoExcluido = Pick<
  Database["public"]["Tables"]["produtos"]["Row"],
  "id" | "deleted_at" | "imagem_urls" | "imagem_url"
>;

/** Só para teste: o sync é privado e não tem outro ponto de entrada sem montar
 *  o hook inteiro e esperar o `setTimeout` do evento `online`. */
export function _syncOfflineUpdatesParaTeste(userId: string): Promise<boolean> {
  return syncOfflineUpdates(userId);
}

/**
 * L10 — envia a fila offline do DONO `userId` (chave `<fila>:<uid>`): nunca
 * olha a fila de outro usuário. Antes de CADA envio confere que a sessão do
 * cliente Supabase ainda é a dele; se não for, encerra a passada — o que já
 * saiu sai da fila dele, o resto fica, e nada é gravado em chave de outro
 * usuário. Item com mais de 72 h não é enviado: produto grava valor ABSOLUTO
 * (`estoque`, `preco_venda`), e o estoque de 30 dias atrás por cima do de
 * hoje o corrompe. Mesmo dentro do prazo, só grava se `ultima_atualizacao`
 * ainda é a versão-base guardada na primeira edição offline.
 */
/** Versões que o servidor devolveu ao gravar a fila offline (id → versão). */
const versoesAposSincronizar = new Map<string, string>();
// A instância que ganha a trava pode não ser a que desenha a lista.
const ouvintesDaSincronizacao = new Set<(userId: string) => void>();

/**
 * Trava do módulo: vários `useProducts` montados (uma tela do painel cada) pedem
 * a sincronização da MESMA fila quase juntos ao voltar a rede. Todos leriam a
 * fila antes de qualquer um gravar; o primeiro mudava a versão do produto no
 * servidor e os outros, com a versão velha, recebiam 0 linhas e avisavam "sua
 * edição offline não foi aplicada" — falso. Por dono de fila, só uma passada
 * roda por vez; quem chega durante ela sai sem avisar. A passada em curso
 * agenda outra se encontrar uma edição nova no fim.
 * A marca nasce de forma síncrona (sem brecha entre conferir e marcar) e morre
 * no fim da passada, dê certo ou erre. Se a passada travar de vez (rede que
 * nunca responde), a marca vence em 2 minutos: uma travada não pode impedir
 * para sempre a fila de sair.
 *
 * Entre ABAS do mesmo aparelho (a fila é um `localStorage` só), a passada roda
 * sob um Web Lock por dono da fila (`comTravaEntreAbas`): a aba que não o
 * consegue sai sem avisar, igual a esta trava. O lock vence no mesmo prazo.
 * Sem `navigator.locks`, vale só a trava do módulo.
 */
const MARGEM_PARADA_COOPERATIVA_MS = 30_000;

type ControleDaTravaDaFila = {
  ativa: () => boolean;
  substituida: () => boolean;
  tempoRestanteMs: () => number;
};

const CONTROLE_DA_TRAVA_SEMPRE_ATIVO: ControleDaTravaDaFila = {
  ativa: () => true,
  substituida: () => false,
  tempoRestanteMs: () => PRAZO_DA_TRAVA_DA_FILA_MS,
};

const filasEmSincronizacao = new Map<string, { desde: number }>();

async function syncOfflineUpdates(
  userId: string,
  silenciosa = false,
  agendarContinuacao?: () => void,
): Promise<boolean> {
  const emCurso = filasEmSincronizacao.get(userId);
  if (emCurso && Date.now() - emCurso.desde < PRAZO_DA_TRAVA_DA_FILA_MS) {
    return false;
  }
  const minhaMarca = { desde: Date.now() };
  filasEmSincronizacao.set(userId, minhaMarca);
  const controleDaTrava: ControleDaTravaDaFila = {
    ativa: () =>
      filasEmSincronizacao.get(userId) === minhaMarca &&
      Date.now() - minhaMarca.desde < PRAZO_DA_TRAVA_DA_FILA_MS,
    substituida: () => filasEmSincronizacao.get(userId) !== minhaMarca,
    tempoRestanteMs: () =>
      PRAZO_DA_TRAVA_DA_FILA_MS - (Date.now() - minhaMarca.desde),
  };
  try {
    return await comTravaEntreAbas(
      `ikcous-fila-produtos:${userId}`,
      false,
      () =>
        sincronizarFilaDoUsuario(
          userId,
          silenciosa,
          agendarContinuacao,
          controleDaTrava,
        ),
      PRAZO_DA_TRAVA_DA_FILA_MS,
    );
  } finally {
    // Só solta a própria marca: a de uma passada mais nova não é minha.
    if (filasEmSincronizacao.get(userId) === minhaMarca) {
      filasEmSincronizacao.delete(userId);
    }
  }
}

/**
 * Recusa PERMANENTE do banco: classe 23 do Postgres (dado recusado: unicidade
 * 23505, não-nulo 23502, chave estrangeira 23503, check 23514) ou 42501 (sem
 * permissão / política de linha). O mesmo envio repetido recebe a mesma
 * resposta; só rede, 5xx e estouro de tempo valem nova tentativa.
 */
function codigoDoBanco(err: unknown): string | undefined {
  if (typeof err !== "object" || err === null || !("code" in err)) {
    return undefined;
  }
  return typeof err.code === "string" ? err.code : undefined;
}

function erroDoBancoEhPermanente(err: unknown): boolean {
  const codigo = codigoDoBanco(err);
  return (
    codigo !== undefined && (codigo.startsWith("23") || codigo === "42501")
  );
}

function motivoDaRecusaDoBanco(err: unknown): string {
  const codigo = codigoDoBanco(err);
  if (codigo === "23505") {
    return "esse valor já existe em outro produto, como o código de barras";
  }
  if (codigo === "42501") return "sem permissão para alterar este produto";
  return "o banco não aceitou esses valores";
}

/** Tentativas de gravar sobre a versão lida: cada venda que entra entre a
 * leitura e o UPDATE invalida a versão e pede nova leitura. */
const TENTATIVAS_SOBRE_A_VERSAO_LIDA = 3;

type DesfechoDaVersaoQueMudou =
  | { tipo: "aplicada"; versao: unknown }
  | { tipo: "conflito"; campos: string[]; motivo: string }
  | { tipo: "excluido" }
  | { tipo: "corrida" };

/**
 * A versão-base já não é a do servidor (uma venda, outra aba, outro
 * aparelho): em vez de descartar a edição, compara só os campos que ela mexeu
 * (`conflito-da-edicao-offline.ts`). Sem conflito, grava sobre a versão que
 * acabou de ler -- na mesma operação do UPDATE, então outra mudança no
 * intervalo dá 0 linhas e a leitura é refeita. Com conflito (ou valores que
 * já não combinam com o produto), NADA é gravado.
 */
async function aplicarEdicaoSobreAVersaoAtual(
  item: {
    id: string;
    updates: Partial<Product>;
    baseCampos?: Record<string, unknown>;
  },
  estaAtiva: () => boolean = () => true,
  tempoRestanteMs: () => number = () => PRAZO_DA_TRAVA_DA_FILA_MS,
): Promise<DesfechoDaVersaoQueMudou> {
  for (
    let tentativa = 0;
    tentativa < TENTATIVAS_SOBRE_A_VERSAO_LIDA;
    tentativa++
  ) {
    if (!estaAtiva()) return { tipo: "corrida" };
    if (
      tentativa > 0 &&
      tempoRestanteMs() <
        PRAZO_DE_LER_O_PRODUTO_MS + PRAZO_DE_GRAVAR_O_PRODUTO_MS
    ) {
      return { tipo: "corrida" };
    }
    // A LEITURA sai da view do admin, não de `produtos`: `authenticated` não lê
    // a coluna `custo` da tabela (migrations 20261070 e 20261160), então
    // `select *` ali dá 42501 -- que `erroDoBancoEhPermanente` tomaria por "sem
    // permissão" e jogaria a edição fora. A view mostra o custo ao admin (o
    // TruthGate abaixo confere preço contra custo) e traz `deleted_at` e
    // `ultima_atualizacao`. A GRAVAÇÃO segue em `produtos`.
    const { data: linha, error: erroDeLeitura } = await aguardarComPrazo(
      Promise.resolve(
        supabase
          .from("vw_produtos_admin")
          .select("*")
          .eq("id", item.id)
          .is("deleted_at", null)
          .maybeSingle(),
      ),
      PRAZO_DE_LER_O_PRODUTO_MS,
      () => erroDeConsultaSemResposta(MENSAGEM_PRODUTO_LEITURA_SEM_RESPOSTA),
    );
    if (!estaAtiva()) return { tipo: "corrida" };
    if (erroDeLeitura) throw erroDeLeitura;
    if (!linha) return { tipo: "excluido" };
    // Sem versão lida não há trava para o UPDATE (a view tipa a coluna como
    // anulável): nada é gravado às cegas.
    const versaoLida = linha.ultima_atualizacao;
    if (typeof versaoLida !== "string") {
      return {
        tipo: "conflito",
        campos: camposDaEdicao(item.updates),
        motivo: MOTIVO_SEM_BASE_DOS_CAMPOS,
      };
    }

    const doServidor = mapProductFromDB(linha);
    const campos = camposEmConflito(item.updates, item.baseCampos, doServidor);
    if (campos.length > 0) {
      return {
        tipo: "conflito",
        campos,
        motivo: item.baseCampos
          ? motivoPorCampos(campos)
          : MOTIVO_SEM_BASE_DOS_CAMPOS,
      };
    }
    // A edição foi conferida contra o produto de QUANDO foi feita; o que mudou
    // em outro campo desde então (custo, preço de antes) pode torná-la
    // inválida junto com ele.
    // `vw_produtos_admin` vem sem a grade: só aplica o axioma do "De" se o patch altera preço ou "De".
    const alteraPrecoOuDe =
      item.updates.price !== undefined ||
      item.updates.originalPrice !== undefined;
    const conferido = produtoParaConferir(doServidor, item.updates);
    try {
      TruthGate.verifyProductAxiom(
        alteraPrecoOuDe
          ? conferido
          : { ...conferido, originalPrice: undefined },
      );
    } catch {
      return {
        tipo: "conflito",
        campos: camposDaEdicao(item.updates),
        motivo: MOTIVO_REGRA_DO_PRODUTO,
      };
    }

    const { data, error } = await aguardarComPrazo(
      Promise.resolve(
        supabase
          .from("produtos")
          .update(atualizacoesDoProdutoParaBanco(item.updates))
          .eq("id", item.id)
          .eq("ultima_atualizacao", versaoLida)
          .is("deleted_at", null)
          .select("id, ultima_atualizacao"),
      ),
      PRAZO_DE_GRAVAR_O_PRODUTO_MS,
      () => erroDeConsultaSemResposta(MENSAGEM_PRODUTO_EDICAO_SEM_RESPOSTA),
    );
    if (!estaAtiva()) return { tipo: "corrida" };
    if (error) throw error;
    if (data?.length) {
      return {
        tipo: "aplicada",
        versao: (data[0] as { ultima_atualizacao?: unknown })
          .ultima_atualizacao,
      };
    }
  }
  return { tipo: "corrida" };
}

function idDoAvisoDoConflitoDaEdicao(idDoProduto: string): string {
  return `conflito-edicao-offline:${idDoProduto}`;
}

/** Tira da fila a edição que ficou marcada como conflito (a lojista escolheu
 * descartar). Só a MARCADA: se ela já reeditou o produto, o item novo é outro. */
function descartarEdicaoEmConflito(chaveDaFila: string, idDoProduto: string) {
  try {
    const bruta = JSON.parse(localStorage.getItem(chaveDaFila) || "[]");
    if (!Array.isArray(bruta)) return;
    const restante = bruta.filter(
      (i: any) => !(i?.id === idDoProduto && i.conflito),
    );
    toast.dismiss(idDoAvisoDoConflitoDaEdicao(idDoProduto));
    if (restante.length === bruta.length) return;
    if (restante.length > 0) {
      localStorage.setItem(chaveDaFila, JSON.stringify(restante));
    } else {
      localStorage.removeItem(chaveDaFila);
    }
    toast.info("Edição offline descartada.");
  } catch (err) {
    console.error("[Offline Sync] Não consegui descartar a edição:", err);
  }
}

/**
 * Persiste no storage o progresso de UM item já decidido enquanto a trava da
 * passada ainda está ativa. Se um item seguinte demorar e cruzar o teto de
 * `PRAZO_DA_TRAVA_DA_FILA_MS`, os itens anteriores já gravados no servidor não
 * ficam abandonados na fila com `baseUpdatedAt` antiga (o que gerava falso
 * "NÃO foi aplicada" na passada seguinte, especialmente em `stock`/`sold`).
 */
function persistirProgressoParcialDoProduto(
  chaveDaFila: string,
  item: { id: string; timestamp?: unknown },
  desfecho:
    | { tipo: "removido"; novaVersao?: unknown }
    | { tipo: "conflito"; itemMarcado: Record<string, unknown> },
): void {
  try {
    const bruto = localStorage.getItem(chaveDaFila);
    if (bruto === null) return;
    const filaFresca = JSON.parse(bruto);
    if (!Array.isArray(filaFresca)) return;
    const timestampProcessado = Number(item.timestamp) || 0;
    let mudou = false;
    const proxima: unknown[] = [];
    for (const atual of filaFresca) {
      if (atual?.id !== item.id) {
        proxima.push(atual);
        continue;
      }
      const timestampAtual = Number(atual.timestamp) || 0;
      if (timestampAtual > timestampProcessado) {
        if (
          desfecho.tipo === "removido" &&
          typeof desfecho.novaVersao === "string"
        ) {
          proxima.push({ ...atual, baseUpdatedAt: desfecho.novaVersao });
          mudou = true;
        } else {
          proxima.push(atual);
        }
        continue;
      }
      mudou = true;
      if (desfecho.tipo === "conflito") {
        proxima.push(desfecho.itemMarcado);
      }
    }
    if (!mudou) return;
    if (proxima.length > 0) {
      localStorage.setItem(chaveDaFila, JSON.stringify(proxima));
    } else {
      localStorage.removeItem(chaveDaFila);
    }
  } catch {
    // Melhor esforço: a persistência final trata erros de armazenamento.
  }
}

/** Aviso FIXO (não some sozinho): a edição está guardada e não subiu. O mesmo
 * `id` em toda passada troca o aviso no lugar em vez de empilhar. */
function avisarConflitoDaEdicao(
  chaveDaFila: string,
  nomeDoProduto: string,
  item: { id: string; updates: Partial<Product> },
  motivo: string,
) {
  toast.warning(
    mensagemDoConflitoDaEdicao(nomeDoProduto, item.updates, motivo),
    {
      id: idDoAvisoDoConflitoDaEdicao(item.id),
      duration: Number.POSITIVE_INFINITY,
      action: {
        label: "Descartar edição",
        onClick: () => descartarEdicaoEmConflito(chaveDaFila, item.id),
      },
    },
  );
}

async function sincronizarFilaDoUsuario(
  userId: string,
  // Retentativa por renovação do token (`criarReligadorDaFila`): não pisca o
  // "Sincronizando…" a cada tentativa. O resultado (sucesso/falha) é avisado.
  silenciosa = false,
  agendarContinuacao?: () => void,
  controleDaTrava: ControleDaTravaDaFila = CONTROLE_DA_TRAVA_SEMPRE_ATIVO,
): Promise<boolean> {
  const chaveDaFila = chaveDoUsuario(CHAVE_BASE_DA_FILA_DE_PRODUTOS, userId);
  paradasPelaRede.delete(chaveDaFila);
  falhasPassageirasDaFila.delete(chaveDaFila);
  if (typeof window === "undefined" || !navigator.onLine) return false;

  // Declarado fora do try: se o storage falhar na ESCRITA, depois dos envios,
  // o catch precisa resolver ESTE toast em vez de deixá-lo "Sincronizando…".
  let toastId: string | number | undefined;
  let concluida = false;
  let desmarcar: (() => void) | undefined;
  const estaAtiva = controleDaTrava.ativa;
  const paradaPelaRedeNaSessao = () => {
    if (!concluida && estaAtiva()) paradasPelaRede.add(chaveDaFila);
  };
  try {
    // A leitura vive dentro do try: armazenamento bloqueado (SecurityError) é
    // "a sincronização não concluiu", nunca uma promessa rejeitada.
    const queueStr = localStorage.getItem(chaveDaFila);
    if (!queueStr) return false;

    desmarcar = marcarOperacaoSensivel("fila-offline-de-produtos");
    const filaBruta = JSON.parse(queueStr);
    if (!Array.isArray(filaBruta) || filaBruta.length === 0) return false;

    // Sem timestamp numérico o item não prova a própria idade: valor absoluto
    // de idade desconhecida não se envia. Leitura e gravação síncronas
    // (nenhuma gravação da aba se intercala).
    const { validos: queue, vencidos } = separarItensVencidos(
      filaBruta,
      Date.now(),
      "vencido",
    );
    if (vencidos.length > 0) {
      // O aviso fixo de uma edição em conflito não sobrevive à edição.
      for (const vencido of vencidos) {
        if (typeof vencido?.id === "string") {
          toast.dismiss(idDoAvisoDoConflitoDaEdicao(vencido.id));
        }
      }
      if (queue.length > 0) {
        localStorage.setItem(chaveDaFila, JSON.stringify(queue));
      } else {
        localStorage.removeItem(chaveDaFila);
      }
      toast.warning(
        vencidos.length === 1
          ? "1 alteração offline antiga foi descartada (mais de 72 horas na fila)."
          : `${vencidos.length} alterações offline antigas foram descartadas (mais de 72 horas na fila).`,
      );
    }
    if (queue.length === 0) return false;

    const remainingQueue: any[] = [];
    // Edição que NÃO subiu por conflito de campo: segue na fila, marcada
    // (`conflito`), e não é reenviada até a lojista decidir ou os 72 h vencerem.
    const emConflito: any[] = [];
    const discarded: string[] = [];
    // Só o que ESTA passada gravou (o `versoesAposSincronizar` do módulo pode
    // ter sobra de outra passada).
    const versoesDestaPassada = new Map<string, string>();
    let conflitos = 0;
    let syncedCount = 0;
    let interrompida = false;
    let expirou = false;
    let paradaCooperativa = false;
    let naoTentados: any[] = [];
    if (!silenciosa) {
      toastId = toast.loading(
        queue.length === 1
          ? "Sincronizando 1 atualização pendente offline..."
          : `Sincronizando ${queue.length} atualizações pendentes offline...`,
      );
    }

    for (const [indice, item] of queue.entries()) {
      if (!estaAtiva()) {
        expirou = true;
        break;
      }
      if (
        indice > 0 &&
        controleDaTrava.tempoRestanteMs() < MARGEM_PARADA_COOPERATIVA_MS
      ) {
        // Para cooperativamente ainda sob a trava ativa: grava o progresso dos
        // produtos já sincronizados no storage e continua na rodada seguinte.
        paradaCooperativa = true;
        naoTentados = queue.slice(indice);
        break;
      }
      const { id, updates } = item;

      // Já marcada em outra passada: não relê nem regrava; o aviso fixo volta
      // (mesmo `id`, troca no lugar) para quem abriu o painel agora.
      if (item.conflito) {
        conflitos += 1;
        emConflito.push(item);
        if (!silenciosa) {
          avisarConflitoDaEdicao(
            chaveDaFila,
            item.productName || updates?.name || id,
            item,
            typeof item.conflito.motivo === "string"
              ? item.conflito.motivo
              : MOTIVO_SEM_BASE_DOS_CAMPOS,
          );
        }
        continue;
      }

      // TruthGate: a fila vive no localStorage e pode ter sido adulterada entre
      // o enfileiramento e o sync. Sem isto a alteração entra direto em
      // `produtos` sem passar por nenhum axioma.
      try {
        TruthGate.verifyProductAxiom(updates);
      } catch (err: any) {
        // Violação de axioma é permanente: retentar não conserta, só refaz o
        // loop para sempre. Descarta o item em vez de devolver para a fila.
        console.error(
          "[Offline Sync] Item rejeitado pelo TruthGate %s:",
          id,
          err,
        );
        discarded.push(id);
        if (indice < queue.length - 1 && estaAtiva()) {
          persistirProgressoParcialDoProduto(chaveDaFila, item, {
            tipo: "removido",
          });
        }
        continue;
      }

      // L10 — a sessão é conferida imediatamente antes de CADA envio: a
      // passada começou com o dono da fila e a tela pode ter trocado de conta
      // no meio (tablet de balcão). Se já não é a dele, o envio NÃO sai: o
      // resto fica na fila dele (entra na fila final abaixo, sem contar como
      // falha) e nada é gravado em outra chave.
      const sessaoValida = await aguardarComPrazo(
        Promise.resolve(sessaoAindaEhDoDono(userId, paradaPelaRedeNaSessao)),
        PRAZO_DE_LER_O_PRODUTO_MS,
        () => erroDeConsultaSemResposta(),
      ).catch(() => {
        paradaPelaRedeNaSessao();
        return false;
      });
      if (!estaAtiva()) {
        expirou = true;
        break;
      }
      if (!sessaoValida) {
        interrompida = true;
        naoTentados = queue.slice(indice);
        break;
      }

      try {
        const nomeDoProduto = item.productName || updates.name || id;
        // Item legado sem base não prova frescor. Nunca adota a versão de
        // agora: isso autorizaria uma edição antiga a sobrescrever a nova.
        if (
          typeof item.baseUpdatedAt !== "string" ||
          !Number.isFinite(Date.parse(item.baseUpdatedAt))
        ) {
          conflitos += 1;
          toast.warning(
            `A edição offline do produto ${nomeDoProduto} não foi aplicada: não foi possível confirmar a versão original. Confira o produto e edite novamente.`,
          );
          if (indice < queue.length - 1 && estaAtiva()) {
            persistirProgressoParcialDoProduto(chaveDaFila, item, {
              tipo: "removido",
            });
          }
          continue;
        }

        const dbUpdates: Database["public"]["Tables"]["produtos"]["Update"] =
          {};
        if (updates.name !== undefined) dbUpdates.nome = updates.name;
        if (updates.description !== undefined)
          dbUpdates.descricao = updates.description;
        if (updates.price !== undefined) dbUpdates.preco_venda = updates.price;
        if (updates.costPrice !== undefined)
          dbUpdates.custo = updates.costPrice;
        if (updates.originalPrice !== undefined)
          dbUpdates.preco_original = updates.originalPrice;
        if (updates.stock !== undefined) dbUpdates.estoque = updates.stock;
        // `null` = volta ao padrão (5); zero é escolha da lojista. Só
        // `undefined` ("não mexi") fica de fora — nunca `||` aqui.
        if (updates.estoqueMinimo !== undefined)
          dbUpdates.estoque_minimo = updates.estoqueMinimo;
        if (updates.category !== undefined)
          dbUpdates.categoria = updates.category;
        if (updates.images !== undefined) {
          dbUpdates.imagem_urls = updates.images;
          dbUpdates.imagem_url = updates.images[0] || null;
        }
        if (updates.isActive !== undefined) dbUpdates.ativo = updates.isActive;
        if (updates.isBestseller !== undefined)
          dbUpdates.is_bestseller = updates.isBestseller;
        if (updates.freeShipping !== undefined)
          dbUpdates.frete_gratis = updates.freeShipping;
        if (updates.metaTitle !== undefined)
          dbUpdates.meta_title = updates.metaTitle;
        if (updates.metaDescription !== undefined)
          dbUpdates.meta_description = updates.metaDescription;
        if (updates.tags !== undefined) dbUpdates.tags = updates.tags;
        if (updates.sold !== undefined) dbUpdates.sold = updates.sold;
        if (updates.sku !== undefined) dbUpdates.codigo = updates.sku || null;
        if (updates.codigoBarras !== undefined)
          dbUpdates.codigo_barras = updates.codigoBarras || null;
        if (updates.weightKg !== undefined)
          dbUpdates.peso_kg = updates.weightKg;
        if (updates.widthCm !== undefined)
          dbUpdates.largura_cm = updates.widthCm;
        if (updates.heightCm !== undefined)
          dbUpdates.altura_cm = updates.heightCm;
        if (updates.lengthCm !== undefined)
          dbUpdates.comprimento_cm = updates.lengthCm;

        // Compara e grava na mesma operação: uma leitura antes do UPDATE
        // deixaria outra aba alterar o produto no intervalo. Não converte a
        // data para ISO/Date: isso perderia os microssegundos do Postgres.
        const { data, error } = await aguardarComPrazo(
          Promise.resolve(
            supabase
              .from("produtos")
              .update(dbUpdates)
              .eq("id", id)
              .eq("ultima_atualizacao", item.baseUpdatedAt)
              .is("deleted_at", null)
              .select("id, ultima_atualizacao"),
          ),
          PRAZO_DE_GRAVAR_O_PRODUTO_MS,
          () => erroDeConsultaSemResposta(MENSAGEM_PRODUTO_EDICAO_SEM_RESPOSTA),
        );
        if (!estaAtiva()) {
          expirou = true;
          break;
        }

        if (error) throw error;
        let novaVersao: unknown = (
          data?.[0] as { ultima_atualizacao?: unknown } | undefined
        )?.ultima_atualizacao;
        if (!data?.length) {
          // A versão andou (uma venda, outra aba): confere campo a campo em
          // vez de descartar a digitação por causa de um campo que ela não
          // mexeu.
          const desfecho = await aplicarEdicaoSobreAVersaoAtual(
            item,
            estaAtiva,
            controleDaTrava.tempoRestanteMs,
          );
          if (!estaAtiva()) {
            expirou = true;
            break;
          }
          if (desfecho.tipo === "excluido") {
            conflitos += 1;
            toast.warning(
              `O produto ${nomeDoProduto} foi excluído em outro lugar; sua edição offline não foi aplicada.`,
            );
            if (indice < queue.length - 1 && estaAtiva()) {
              persistirProgressoParcialDoProduto(chaveDaFila, item, {
                tipo: "removido",
              });
            }
            continue;
          }
          if (desfecho.tipo === "conflito") {
            conflitos += 1;
            const itemMarcado = {
              ...item,
              conflito: {
                campos: desfecho.campos,
                motivo: desfecho.motivo,
                desde: Date.now(),
              },
            };
            emConflito.push(itemMarcado);
            if (indice < queue.length - 1 && estaAtiva()) {
              persistirProgressoParcialDoProduto(chaveDaFila, item, {
                tipo: "conflito",
                itemMarcado,
              });
            }
            avisarConflitoDaEdicao(
              chaveDaFila,
              nomeDoProduto,
              item,
              desfecho.motivo,
            );
            continue;
          }
          if (desfecho.tipo === "corrida") {
            // Mudanças seguidas no mesmo produto: não é conflito, é a vez
            // seguinte (a fila volta e o recuo tenta de novo).
            remainingQueue.push(item);
            continue;
          }
          novaVersao = desfecho.versao;
        }
        syncedCount += 1;
        // A versão nova vira a base da PRÓXIMA edição offline deste produto:
        // sem isto, a lista (só a página 0 é recarregada) guardaria a versão
        // velha e a segunda edição seria descartada como "alterada em outro
        // lugar" por causa da própria sincronização.
        if (typeof novaVersao === "string") {
          versoesAposSincronizar.set(id, novaVersao);
          versoesDestaPassada.set(id, novaVersao);
        }
        if (indice < queue.length - 1 && estaAtiva()) {
          persistirProgressoParcialDoProduto(chaveDaFila, item, {
            tipo: "removido",
            novaVersao,
          });
        }
      } catch (err) {
        if (!estaAtiva()) {
          expirou = true;
          break;
        }
        console.error("[Offline Sync] Failed to sync product %s:", id, err);
        if (erroDoBancoEhPermanente(err)) {
          // O banco recusou o VALOR (unicidade, nulo, check, chave) ou a
          // PERMISSÃO: tentar de novo repete a recusa até as 72 h. Sai da fila
          // com aviso, igual ao conflito acima (`conflitos` também impede o
          // "sincronizado com sucesso" falso) e não marca nova tentativa.
          conflitos += 1;
          toast.warning(
            `A edição offline do produto ${item.productName || updates?.name || id} foi descartada: o servidor a recusou e tentar de novo não resolve (${motivoDaRecusaDoBanco(err)}). Confira o produto e edite novamente.`,
          );
          if (indice < queue.length - 1 && estaAtiva()) {
            persistirProgressoParcialDoProduto(chaveDaFila, item, {
              tipo: "removido",
            });
          }
          continue;
        }
        remainingQueue.push(item);
      }
    }

    if (expirou || !estaAtiva()) {
      if (syncedCount > 0) clearAnalyticsCache();
      if (!controleDaTrava.substituida() && navigator.onLine) {
        falhasPassageirasDaFila.add(chaveDaFila);
      }
      if (toastId !== undefined && typeof toast.dismiss === "function") {
        toast.dismiss(toastId);
      }
      return false;
    }

    // Edição enfileirada DURANTE o sync (a conexão oscilou e o lojista mexeu
    // em outro produto) não está em `queue`: relê a fila fresca e preserva o
    // que é novo ou foi reeditado depois do envio, em vez de apagá-lo.
    const idsEnviados = new Map<string, number>(
      queue.map((i: any) => [i.id, Number(i.timestamp) || 0]),
    );
    let filaFresca: any[] = [];
    let filaFrescaLegivel = false;
    try {
      const bruto = localStorage.getItem(chaveDaFila);
      const bruta = bruto === null ? [] : JSON.parse(bruto);
      if (Array.isArray(bruta)) {
        filaFresca = bruta;
        filaFrescaLegivel = true;
      }
    } catch {
      filaFresca = [];
    }
    // "Descartar edição" ou outra aba pode ter removido itens DURANTE a
    // passada: o item que já saiu da fila fresca não volta por `emConflito`,
    // `remainingQueue` nem `naoTentados`. Fila ilegível não prova remoção:
    // nesse caso ficam todos.
    const idsNaFilaFresca = new Set(filaFresca.map((i: any) => i?.id));
    const emConflitoQueSegue = filaFrescaLegivel
      ? emConflito.filter((i: any) => idsNaFilaFresca.has(i.id))
      : emConflito;
    const remainingQueSeguem = filaFrescaLegivel
      ? remainingQueue.filter((i: any) => idsNaFilaFresca.has(i.id))
      : remainingQueue;
    const naoTentadosQueSeguem = filaFrescaLegivel
      ? naoTentados.filter((i: any) => idsNaFilaFresca.has(i.id))
      : naoTentados;
    // Reedição de um produto que ESTA passada acabou de gravar: a primeira
    // gravação já mudou a versão no servidor, e a reedição (que já leva os
    // campos da primeira, fundidos) guarda a base antiga. Sem avançá-la, a
    // próxima passada daria 0 linhas e descartaria a edição como conflito.
    const novos = filaFresca
      .filter((i: any) => {
        const enviado = idsEnviados.get(i?.id);
        return enviado === undefined || (Number(i.timestamp) || 0) > enviado;
      })
      .map((i: any) => {
        const versao = versoesDestaPassada.get(i.id);
        return versao ? { ...i, baseUpdatedAt: versao } : i;
      });
    const idsNovos = new Set(novos.map((i: any) => i.id));
    // `naoTentados` (passada interrompida por troca de sessão) volta para a
    // fila do dono como o que falhou volta: sem eles, `idsEnviados` os daria
    // por enviados. Fora isso, a conta é a de sempre.
    const filaFinal = [
      ...[
        ...remainingQueSeguem,
        ...naoTentadosQueSeguem,
        ...emConflitoQueSegue,
      ].filter((i: any) => !idsNovos.has(i.id)),
      ...novos,
    ];

    if (filaFinal.length > 0) {
      localStorage.setItem(chaveDaFila, JSON.stringify(filaFinal));
    } else {
      localStorage.removeItem(chaveDaFila);
    }
    // Item devolvido por falha (servidor 500, estouro de tempo): o hook marca
    // nova passada (`criarRecuoDaFila`) -- com a rede estável nenhum `online`
    // novo viria. Só DEPOIS de a fila final estar gravada; passada
    // interrompida (conta trocada, rede ao ler a sessão) tem os seus próprios
    // caminhos. A versão-base (`baseUpdatedAt`) segue valendo em cada envio.
    if (!interrompida && remainingQueSeguem.length > 0) {
      falhasPassageirasDaFila.add(chaveDaFila);
    }
    if (interrompida) {
      // A sessão trocou no meio: sem toast de sucesso nem de falha — a
      // passada não terminou e o dono a refaz quando voltar. (Se foi a rede
      // que impediu a renovação do token, o efeito do hook refaz sozinho
      // quando a sessão voltar.) `dismiss()` sem id apagaria TODOS os avisos.
      if (toastId !== undefined) toast.dismiss(toastId);
      if (discarded.length > 0) {
        toast.warning(
          `${discarded.length} ${discarded.length === 1 ? "alteração feita sem internet foi descartada" : "alterações feitas sem internet foram descartadas"} porque o produto não aceita esses valores (por exemplo, preço ou estoque inválido). Confira o produto.`,
        );
      }
      return syncedCount > 0;
    }
    if (remainingQueSeguem.length > 0) {
      toast.error(
        `Falha ao sincronizar ${remainingQueSeguem.length} ${remainingQueSeguem.length === 1 ? "alteração" : "alterações"}. Tentando novamente mais tarde.`,
        { id: toastId },
      );
    } else {
      if (syncedCount > 0) clearAnalyticsCache();
      if (
        filaFinal.length > 0 ||
        discarded.length > 0 ||
        conflitos > 0 ||
        syncedCount === 0
      ) {
        if (toastId !== undefined) toast.dismiss(toastId);
      } else {
        toast.success(
          "Todas as atualizações pendentes foram sincronizadas com sucesso!",
          { id: toastId },
        );
      }
    }

    // Descartados por violação de axioma nunca voltam para a fila — avisa o
    // admin de que a alteração feita offline foi perdida de propósito.
    if (discarded.length > 0) {
      toast.warning(
        `${discarded.length} ${discarded.length === 1 ? "alteração feita sem internet foi descartada" : "alterações feitas sem internet foram descartadas"} porque o produto não aceita esses valores (por exemplo, preço ou estoque inválido). Confira o produto.`,
      );
    }

    // Se já há retentativa por falha, ela também leva as edições novas e o
    // restante de uma parada cooperativa.
    const temRestanteParaContinuar =
      novos.length > 0 ||
      (paradaCooperativa && naoTentadosQueSeguem.length > 0);
    if (
      temRestanteParaContinuar &&
      remainingQueSeguem.length === 0 &&
      navigator.onLine
    ) {
      if (agendarContinuacao) {
        agendarContinuacao();
      } else if (paradaCooperativa) {
        falhasPassageirasDaFila.add(chaveDaFila);
      }
    }
    return syncedCount > 0;
  } catch (e) {
    console.error("[Offline Sync] Error parsing offline updates queue:", e);
    // Falha depois do toast de carregamento (escrita da fila no storage):
    // resolve-o com a falha. A fila antiga continua no storage e é refeita
    // na próxima tentativa; nunca se declara "sincronizado" nem se recarrega.
    if (toastId !== undefined) {
      if (estaAtiva()) {
        toast.error(
          "Não foi possível salvar a fila de produtos offline neste dispositivo. Tentando novamente mais tarde.",
          { id: toastId },
        );
      } else if (typeof toast.dismiss === "function") {
        toast.dismiss(toastId);
      }
    }
    return false;
  } finally {
    concluida = true;
    desmarcar?.();
  }
}

// Regex do prefixo que `issueReceipt` (src/utils/truth_gate.ts) grava em
// TODA exceção que `TruthGate.verifyProductAxiom`/`verifyVariantAxiom`
// lançam — "Validação de Produto Falhou: ..." ou "Validação de Variante
// Falhou: ...". Nasce no próprio app, ANTES de qualquer chamada de rede
// (addProduct, updateProduct e os cinco caminhos de variante chamam o
// TruthGate antes do `.insert()`/`.update()`/`.upsert()`), então é a única
// recusa que sabemos traduzir regra por regra: o prefixo fica, e cada
// "Axiom violation: <código>" vira a frase em português da tabela abaixo
// (revisão de useProducts-1608: o código em inglês não dizia à lojista que
// o limite era 10.000 nem que o problema era o estoque).
const PREFIXO_ERRO_TRUTHGATE = /^Validação de (Produto|Variante) Falhou:/;

// Map em vez de objeto indexado: mesmo padrão de CustomerPaymentBadge, para
// a busca por chave dinâmica não acender o security/detect-object-injection.
const FRASE_DO_AXIOMA: ReadonlyMap<string, string> = new Map([
  ["identity_required", "informe o nome do produto"],
  ["price_required", "informe o preço"],
  ["stock_required", "informe o estoque"],
  ["price_not_numeric", "o preço precisa ser um número"],
  ["stock_not_numeric", "o estoque precisa ser um número"],
  ["cost_price_not_numeric", "o preço de custo precisa ser um número"],
  ["original_price_not_numeric", "o preço de antes precisa ser um número"],
  ["price_non_negative", "o preço não pode ser negativo"],
  ["stock_limit_exceeded", "o estoque não pode passar de 10.000 unidades"],
  ["stock_negative", "o estoque não pode ser negativo"],
  ["identity_null_error", "o nome do produto não pode ficar vazio"],
  ["cost_price_negative", "o preço de custo não pode ser negativo"],
  [
    "original_price_must_be_greater_than_promo_price",
    'o preço de antes ("De") precisa ser maior que o preço de venda',
  ],
  [
    "variant_price_override_negative",
    "o preço da variação não pode ser negativo",
  ],
  [
    "variant_stock_limit_exceeded",
    "o estoque da variação não pode passar de 10.000 unidades",
  ],
  ["variant_stock_negative", "o estoque da variação não pode ser negativo"],
  ["variant_identity_null_error", "a variação precisa de um nome"],
  ["variant_value_null_error", "a variação precisa de um valor"],
]);

/** "Validação de X Falhou: Axiom violation: a, Axiom violation: b" →
 * "Validação de X Falhou: frase de a; frase de b." Código desconhecido
 * fica como veio (melhor o código do que esconder a regra). */
function traduzirRecusaDoTruthGate(texto: string): string {
  const prefixo = texto.match(PREFIXO_ERRO_TRUTHGATE)?.[0] ?? "";
  const violacoes = texto
    .slice(prefixo.length)
    .split(",")
    .map((parte) => parte.trim())
    .filter(Boolean)
    .map((parte) => {
      const codigo = parte.replace(/^Axiom violation:\s*/, "");
      return FRASE_DO_AXIOMA.get(codigo) ?? parte;
    });
  return `${prefixo} ${violacoes.join("; ")}.`;
}

/**
 * Os dois índices únicos parciais que a migration 20261160000000 criou para
 * `codigo_barras` (um em `produtos`, outro em `product_variants` — a
 * unicidade não cruza entre as duas tabelas, mas o 23505 de qualquer um dos
 * dois chega aqui pela mesma mensagem amigável). Checar pelo nome E pela
 * substring "codigo_barras" (redundante de propósito: o nome do índice já
 * contém a substring, mas se o Postgres um dia devolver só o detail sem o
 * nome da constraint, a substring ainda pega).
 */
const INDICE_CODIGO_DE_BARRAS =
  /produtos_codigo_barras_unico|product_variants_codigo_barras_unico|codigo_barras/;

/**
 * Traduz a recusa crua de cadastrar/atualizar produto ou variação
 * (INSERT/UPDATE/UPSERT em `vw_produtos_admin`/`product_variants`, ou a
 * validação do TruthGate que roda antes deles nos oito pontos que chamam
 * esta função) para o que a lojista lê na tela.
 *
 * Qualquer coisa que NÃO seja a mensagem do TruthGate ou o 23505 do índice de
 * código de barras — erro do PostgREST (nome de coluna, restrição, código
 * Postgres), falha de rede, ou causa nunca vista — não tem tradução
 * específica conhecida aqui: sem uma definição viva das colunas/constraints
 * de `vw_produtos_admin` para mapear causa por causa (ao contrário de
 * `mensagemAmigavelErroPedido`, que tem o `RAISE EXCEPTION` da própria RPC em
 * português como fonte), o único jeito de não presumir é cair no genérico de
 * acordo com a ação em curso.
 */
export function mensagemAmigavelErroProduto(
  error: unknown,
  acao: "cadastrar" | "atualizar",
): string {
  const conhecida = traduzirRecusaConhecida(error);
  if (conhecida) return conhecida;

  return acao === "cadastrar"
    ? "Não foi possível cadastrar o produto agora. Confira os dados e tente novamente."
    : "Não foi possível atualizar o produto agora. Confira os dados e tente novamente.";
}

/** O aviso de "sem resposta" manda ela conferir a lista: precisa de tempo para ler. */
const DURACAO_DO_AVISO_SEM_RESPOSTA_MS = 15_000;

/**
 * O aviso de falha de gravar produto. Sem resposta da rede (prazo estourado) a
 * frase é a de conferir a lista e fica mais tempo na tela; qualquer outra
 * falha segue exatamente como antes.
 */
function avisarFalhaDoProduto(
  error: unknown,
  acao: "cadastrar" | "atualizar",
): void {
  const frase = mensagemAmigavelErroProduto(error, acao);
  if (ehConsultaSemResposta(error)) {
    toast.error(frase, { duration: DURACAO_DO_AVISO_SEM_RESPOSTA_MS });
    return;
  }
  toast.error(frase);
}

/**
 * Espera o que sobra DEPOIS de a gravação principal ter dado certo (reler o
 * catálogo inteiro, copiar para o backup a foto removida), sem deixar isso
 * segurar o botão em "Salvando…": passou do prazo, a tela segue e o resto
 * termina em segundo plano. A falha dessa parte é engolida — o produto JÁ
 * está gravado, e dizer "não consegui salvar" aqui levaria a repetir o
 * cadastro e duplicar o produto. O catálogo se relê na próxima abertura.
 */
async function esperarOQueSobraDepoisDeGravar(
  tarefa: () => Promise<unknown>,
): Promise<void> {
  try {
    await aguardarComPrazo(
      (async () => tarefa())(),
      PRAZO_DO_QUE_SOBRA_APOS_GRAVAR_O_PRODUTO_MS,
      () => erroDeConsultaSemResposta(),
    );
  } catch (erro) {
    console.warn(
      "[useProducts] O que sobrou depois de gravar não terminou a tempo:",
      erro,
    );
  }
}

/**
 * O SKU da VARIAÇÃO é único na loja inteira (`product_variants_sku_key`,
 * baseline do schema) — o do PRODUTO (`produtos.codigo`) não tem constraint.
 * Citar o nome da constraint E o detalhe `Key (sku)=` pelo mesmo motivo do
 * índice de código de barras acima: se o Postgres só devolver um dos dois, o
 * outro ainda pega.
 */
const INDICE_SKU_DA_VARIACAO = /product_variants_sku_key|Key \(sku\)=/;

const MSG_SKU_REPETIDO_NO_BANCO =
  "Este SKU já está em outra variação da loja. Cada variação precisa de um SKU diferente.";

/**
 * Apagar variação que já está num pedido: `marketplace_order_items.variant_id`
 * tem chave estrangeira para `product_variants` SEM regra de exclusão
 * (baseline do schema), então o Postgres recusa com 23503. Citar o nome da
 * constraint E a frase da tabela pelo mesmo motivo dos índices acima: se o
 * Postgres só devolver um dos dois, o outro ainda pega. O 23503 de OUTRA
 * chave (ex.: gravar variação de produto que não existe) não casa com
 * nenhum dos dois e segue para o genérico.
 */
const CHAVE_DA_VARIACAO_VENDIDA =
  /marketplace_order_items_variant_id_fkey|update or delete on table "product_variants"/;

const MSG_VARIACAO_JA_VENDIDA =
  "Esta variação já tem vendas e não pode ser excluída. Desligue-a (botão de ligar/desligar na linha da variação) em vez de excluir: ela some da loja e o histórico dos pedidos fica guardado.";

/** O UPDATE não achou o produto e a releitura confirmou: foi excluído. */
const MSG_PRODUTO_EXCLUIDO =
  "Este produto foi excluído em outro aparelho. Recarregue a lista.";

/**
 * Zero linhas pode ser uma exclusão já feita em outro aparelho ou perda de
 * permissão (RLS). A resposta sozinha não distingue as duas situações.
 */
const MSG_PRODUTO_NAO_EXCLUIDO =
  "O produto não foi excluído agora. Ele já foi excluído em outro aparelho ou sua conta não tem mais permissão. Recarregue a lista de Produtos.";
const MSG_PRODUTOS_NAO_ALTERADOS =
  "Nada foi alterado: o banco não mexeu em nenhum produto. Sua conta pode ter perdido a permissão de administradora. Saia da conta, entre de novo e confira a lista de Produtos.";
const MSG_VARIACAO_NAO_EXCLUIDA =
  "A variação não foi excluída: o banco não alterou nada. Sua conta pode ter perdido a permissão de administradora. Saia da conta, entre de novo e confira o produto.";

const MSG_SEM_CONEXAO =
  "Sem conexão com a internet. Confira a conexão e tente salvar de novo.";

/**
 * Recusa que o app gerou ele mesmo, em português, ANTES de gravar qualquer
 * coisa (hoje: SKU de variação repetido). A tradutora a deixa passar como
 * veio — é a frase que a lojista deve ler, não um texto técnico a esconder.
 */
class RecusaDoCadastroDeProduto extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RecusaDoCadastroDeProduto";
  }
}

/**
 * As recusas que sabemos dizer pelo nome, ou `null` quando não há tradução
 * conhecida (e quem chama escolhe a frase genérica da ação em curso).
 *
 * Só entra aqui causa que a lojista consegue resolver sozinha e cujo sinal é
 * inequívoco: o texto do TruthGate, o 23505 de dois índices únicos
 * (código de barras, SKU da variação), o 23503 de variação que já tem
 * vendas, sessão vencida/sem permissão
 * (42501 = RLS ou grant recusado, PGRST301/303 = JWT inválido) e a falha do
 * `fetch` sem resposta do servidor.
 */
function traduzirRecusaConhecida(error: unknown): string | null {
  if (error instanceof RecusaDoCadastroDeProduto) return error.message;
  // O prazo da tela estourou (`aguardarComPrazo`): a frase já nasceu em
  // português e diz o que fazer, sem afirmar se gravou ou não.
  if (ehConsultaSemResposta(error)) return (error as Error).message;

  const detalhes = (error ?? {}) as {
    message?: unknown;
    details?: unknown;
    code?: unknown;
  };
  const textoOriginal =
    typeof detalhes.message === "string" ? detalhes.message : "";

  if (PREFIXO_ERRO_TRUTHGATE.test(textoOriginal)) {
    return traduzirRecusaDoTruthGate(textoOriginal);
  }

  const textoDetalhe =
    typeof detalhes.details === "string" ? detalhes.details : "";
  const ehUnicoViolado = detalhes.code === "23505";
  if (
    ehUnicoViolado &&
    INDICE_CODIGO_DE_BARRAS.test(`${textoOriginal} ${textoDetalhe}`)
  ) {
    // A frase só diz o que o banco garante: o índice da variação NÃO olha se o
    // produto dono foi excluído (migration 20261160000000:339-341) e a
    // exclusão é soft (só `produtos.deleted_at`), então esse dono pode estar
    // invisível na lista. O do produto (:335-337) e o gatilho só contam
    // produto não excluído.
    return "Este código de barras já está em outro produto ou variação, inclusive na variação de um produto excluído, que continua segurando o código. Use outro código.";
  }
  if (
    ehUnicoViolado &&
    INDICE_SKU_DA_VARIACAO.test(`${textoOriginal} ${textoDetalhe}`)
  ) {
    return MSG_SKU_REPETIDO_NO_BANCO;
  }

  if (
    detalhes.code === "23503" &&
    CHAVE_DA_VARIACAO_VENDIDA.test(`${textoOriginal} ${textoDetalhe}`)
  ) {
    return MSG_VARIACAO_JA_VENDIDA;
  }

  const erroDeSessao = mensagemDeErroDeSessaoDoPainel(error);
  if (erroDeSessao) return erroDeSessao;

  // `fetch` sem resposta: Chrome "Failed to fetch", Firefox "NetworkError…",
  // Safari "Load failed". O que chega aqui NÃO é um TypeError: o `.catch` do
  // postgrest-js (2.110.1, PostgrestBuilder.then) engole a exceção do fetch e
  // devolve `{ message: "TypeError: Failed to fetch", details: <stack>,
  // hint: "", code: "" }` — objeto simples, que `instanceof TypeError` nunca
  // pega. Por isso a detecção é pelo TEXTO, com `code` vazio: erro de servidor
  // sempre traz `code` (SQLSTATE ou PGRST…), então um texto de banco que só
  // pareça rede não é confundido. O TypeError cru (de código nosso) cai na
  // mesma regra, pois também só tem `message`.
  if (
    !detalhes.code &&
    /failed to fetch|networkerror|load failed|network request failed/i.test(
      textoOriginal,
    )
  ) {
    return MSG_SEM_CONEXAO;
  }

  return null;
}

/**
 * Confere os SKUs da grade ANTES de gravar o produto novo.
 *
 * Por quê: `product_variants.sku` é único na loja inteira, e o cadastro
 * grava o produto primeiro e a grade depois — um SKU repetido derrubava o
 * insert da grade com o produto já criado, deixando um produto SEM variação
 * no catálogo. Conferindo antes, nada é gravado e a lojista lê qual SKU
 * corrigir. Dois casos:
 *  - o mesmo SKU em duas variações da própria grade (nem consulta o banco);
 *  - o SKU já existente em outra variação — dizendo de quem é, e se esse
 *    produto foi EXCLUÍDO (a exclusão é lógica: a variação some da loja mas o
 *    SKU continua reservado pelo índice).
 *
 * Variação sem SKU nunca colide (NULL não conta como repetido) e nem gera
 * consulta. Falha da consulta NÃO bloqueia (sem veredito, o cadastro segue —
 * a colisão real que escapar vira o 23505 traduzido acima).
 *
 * Na EDIÇÃO (`ignorarProdutoId` = o produto que está sendo editado) as
 * variações que este mesmo lote vai REGRAVAR já têm o SKU delas no banco, e não
 * podem ser recusadas por isso — sem a exceção, todo produto com SKU recusaria
 * a si mesmo. A exceção é só para as linhas do próprio produto que o lote
 * regrava (mesmo `id`): uma irmã do mesmo produto que fica de fora do lote
 * continua dona do SKU depois do salvar, então segue contando como colisão.
 * Na RPC, `idsQueSaem` isenta também as irmãs apagadas na mesma transação;
 * uma exclusão recusada ainda será protegida pelo índice único do banco.
 */
async function inspecionarSkusDasVariacoes(
  variantes: ReadonlyArray<{ id?: string | null; sku?: string | null }>,
  ignorarProdutoId?: string,
  idsQueSaem: readonly string[] = [],
): Promise<{ recusa: string | null; donosLocais: Map<string, string> }> {
  const donosLocais = new Map<string, string>();
  const skus = variantes
    .map((v) => (typeof v.sku === "string" ? v.sku.trim() : ""))
    .filter((sku) => sku !== "");
  if (skus.length === 0) return { recusa: null, donosLocais };

  const jaVistos = new Set<string>();
  for (const sku of skus) {
    if (jaVistos.has(sku)) {
      return {
        recusa: `O SKU "${sku}" está em mais de uma variação deste produto. Use um SKU diferente em cada variação.`,
        donosLocais,
      };
    }
    jaVistos.add(sku);
  }

  try {
    // Com prazo: rede pendurada não pode segurar o salvar aqui. Estourou, cai
    // no `catch` abaixo — sem veredito, o cadastro segue (como em qualquer
    // falha desta consulta).
    const { data, error } = await aguardarComPrazo(
      Promise.resolve(
        supabase
          .from("product_variants")
          .select("id, sku, product_id, produtos(nome, deleted_at)" as any)
          .in("sku", skus),
      ),
      PRAZO_DE_CONFERIR_O_SKU_MS,
      () => erroDeConsultaSemResposta(),
    );
    if (error) throw error;

    const idsRegravados = new Set(
      variantes
        .map((v) => v.id)
        .filter(
          (id): id is string =>
            typeof id === "string" && id !== "" && !id.startsWith("temp-"),
        ),
    );
    const idsApagados = new Set(idsQueSaem);
    for (const l of (data ?? []) as any[]) {
      if (
        ignorarProdutoId !== undefined &&
        l.product_id === ignorarProdutoId &&
        idsRegravados.has(l.id) &&
        typeof l.sku === "string" &&
        l.sku.trim() !== ""
      ) {
        donosLocais.set(l.id, l.sku.trim());
      }
    }
    const linha = ((data ?? []) as any[]).find(
      (l) =>
        !(
          ignorarProdutoId !== undefined &&
          l.product_id === ignorarProdutoId &&
          (idsRegravados.has(l.id) || idsApagados.has(l.id))
        ),
    );
    if (!linha) return { recusa: null, donosLocais };

    const dono = Array.isArray(linha.produtos)
      ? linha.produtos[0]
      : linha.produtos;
    if (dono?.deleted_at) {
      return {
        recusa: `O SKU "${linha.sku}" já foi usado em "${dono.nome}", um produto que foi excluído — o SKU continua reservado. Use outro SKU.`,
        donosLocais,
      };
    }
    if (dono?.nome) {
      return {
        recusa: `O SKU "${linha.sku}" já está na variação do produto "${dono.nome}". Cada variação precisa de um SKU diferente.`,
        donosLocais,
      };
    }
    return {
      recusa: `O SKU "${linha.sku}" já está em outra variação da loja. Cada variação precisa de um SKU diferente.`,
      donosLocais,
    };
  } catch (err) {
    console.warn("[useProducts] Não consegui conferir os SKUs agora:", err);
    return { recusa: null, donosLocais };
  }
}

async function conferirSkusDasVariacoes(
  variantes: ReadonlyArray<{ id?: string | null; sku?: string | null }>,
  ignorarProdutoId?: string,
  idsQueSaem: readonly string[] = [],
): Promise<string | null> {
  const { recusa } = await inspecionarSkusDasVariacoes(
    variantes,
    ignorarProdutoId,
    idsQueSaem,
  );
  return recusa;
}

// O produto como a conferência do TruthGate o enxerga ao EDITAR: o gravado com
// o patch por cima. O teto de estoque vale para o estoque que o patch MANDA;
// o que já está gravado (grade que soma mais de 10.000) não reprova uma edição
// que não mexe nele.
function produtoParaConferir(
  atual: Partial<Product> | null | undefined,
  updates: Partial<Product>,
): Partial<Product> {
  const mesclado = { ...(atual ?? {}), ...updates };
  return updates.stock === undefined
    ? { ...mesclado, stock: undefined }
    : mesclado;
}

function atualizacoesDoProdutoParaBanco(updates: Partial<Product>) {
  const dbUpdates: any = {};
  if (updates.name !== undefined) dbUpdates.nome = updates.name;
  if (updates.description !== undefined)
    dbUpdates.descricao = updates.description;
  if (updates.price !== undefined) dbUpdates.preco_venda = updates.price;
  if (updates.costPrice !== undefined) dbUpdates.custo = updates.costPrice;
  if (updates.originalPrice !== undefined)
    dbUpdates.preco_original = updates.originalPrice;
  if (updates.stock !== undefined) dbUpdates.estoque = updates.stock;
  // Mesma regra da fila offline acima: `null` limpa, zero vale.
  if (updates.estoqueMinimo !== undefined)
    dbUpdates.estoque_minimo = updates.estoqueMinimo;
  if (updates.category !== undefined) dbUpdates.categoria = updates.category;
  if (updates.images !== undefined) {
    dbUpdates.imagem_urls = updates.images;
    dbUpdates.imagem_url = updates.images[0] || null;
  }
  if (updates.isActive !== undefined) dbUpdates.ativo = updates.isActive;
  if (updates.isBestseller !== undefined)
    dbUpdates.is_bestseller = updates.isBestseller;
  if (updates.freeShipping !== undefined)
    dbUpdates.frete_gratis = updates.freeShipping;
  if (updates.metaTitle !== undefined) dbUpdates.meta_title = updates.metaTitle;
  if (updates.metaDescription !== undefined)
    dbUpdates.meta_description = updates.metaDescription;
  if (updates.tags !== undefined) dbUpdates.tags = updates.tags;
  if (updates.sold !== undefined) dbUpdates.sold = updates.sold;
  if (updates.sku !== undefined) dbUpdates.codigo = updates.sku || null;
  if (updates.codigoBarras !== undefined)
    dbUpdates.codigo_barras = updates.codigoBarras || null;
  if (updates.weightKg !== undefined) dbUpdates.peso_kg = updates.weightKg;
  if (updates.widthCm !== undefined) dbUpdates.largura_cm = updates.widthCm;
  if (updates.heightCm !== undefined) dbUpdates.altura_cm = updates.heightCm;
  if (updates.lengthCm !== undefined)
    dbUpdates.comprimento_cm = updates.lengthCm;
  return dbUpdates;
}

function variacoesParaBanco(variants: Array<any>, productId?: string) {
  return variants.map((v) => {
    const item: any = {
      name: v.name,
      value: v.value,
      sku: v.sku || null,
      codigo_barras: v.codigoBarras || null,
      price_override: v.priceOverride ?? null,
      active: v.active,
      image_url: v.imageUrl || null,
    };
    if (productId !== undefined) item.product_id = productId;
    // Ausência preserva o estoque vendido; null e o número antigo não.
    if (v.stockIncrement !== undefined) item.stock_increment = v.stockIncrement;
    if (v.id && !v.id.startsWith("temp-")) item.id = v.id;
    return item;
  });
}

/**
 * `salvar_produto_com_grade` atualiza `product_variants` linha a linha, e os
 * índices únicos de `sku` e `codigo_barras` não são deferidos. Quando duas
 * variações da mesma grade invertem ou reaproveitam `sku` ou `codigo_barras`,
 * prepender uma passagem sem `stock_increment` limpando esses dois campos só
 * das linhas existentes em disputa libera ambos os índices na mesma transação
 * atômica — e mantém o payload idêntico quando não há troca nem reuso.
 */
function prepararVariantesParaTrocaDeUnicos(
  dbVariants: Array<any>,
  variantesAntes: ReadonlyArray<{
    id: string;
    sku?: string | null;
    codigoBarras?: string | null;
  }>,
  donosLocaisDeSku: ReadonlyMap<string, string>,
): Array<any> {
  const skuAntigoPorId = new Map<string, string>();
  const codigoAntigoPorId = new Map<string, string>();
  for (const antiga of variantesAntes) {
    const sku = typeof antiga.sku === "string" ? antiga.sku.trim() : "";
    if (sku) skuAntigoPorId.set(antiga.id, sku);
    const codigo =
      typeof antiga.codigoBarras === "string" ? antiga.codigoBarras.trim() : "";
    if (codigo) codigoAntigoPorId.set(antiga.id, codigo);
  }
  for (const [idDaVariacao, sku] of donosLocaisDeSku) {
    const limpo = sku.trim();
    if (limpo) skuAntigoPorId.set(idDaVariacao, limpo);
  }

  const limpezas: Array<any> = [];
  const jaNaLimpeza = new Set<string>();
  for (const [indice, item] of dbVariants.entries()) {
    if (typeof item.id !== "string" || !item.id || jaNaLimpeza.has(item.id)) {
      continue;
    }
    const skuAntigo = skuAntigoPorId.get(item.id);
    const codigoAntigo = codigoAntigoPorId.get(item.id);
    if (!skuAntigo && !codigoAntigo) continue;

    let skuEmDisputa = false;
    let codigoEmDisputa = false;
    for (const [j, outro] of dbVariants.entries()) {
      if (outro.id === item.id) continue;
      // Se `item` já limpa o campo e vem antes de quem vai assumi-lo (ex.:
      // `trocasDeValorComoOpcaoNova`), não precisa duplicar a passagem.
      if (skuAntigo && outro.sku === skuAntigo) {
        if (item.sku !== null || j < indice) skuEmDisputa = true;
      }
      if (codigoAntigo && outro.codigo_barras === codigoAntigo) {
        if (item.codigo_barras !== null || j < indice) {
          codigoEmDisputa = true;
        }
      }
    }
    if (!skuEmDisputa && !codigoEmDisputa) continue;

    jaNaLimpeza.add(item.id);
    const {
      stock_increment: _incremento,
      ...semEstoque
    }: Record<string, unknown> = item;
    limpezas.push({
      ...semEstoque,
      sku: null,
      codigo_barras: null,
    });
  }
  return limpezas.length > 0 ? [...limpezas, ...dbVariants] : dbVariants;
}

/**
 * Duas fichas são a MESMA criação quando nome (sem acento, caixa e espaços
 * repetidos) e preço batem. Na dúvida é "outra": errar para esse lado cria uma
 * ficha a mais (que ela vê na lista); errar para o outro sobrescreveria um
 * produto que já existia.
 */
function ehAMesmaCriacao(
  existente: Pick<Product, "name" | "price">,
  enviado: Pick<Product, "name" | "price">,
): boolean {
  const nome = (texto: string | null | undefined) =>
    (texto ?? "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
  const nomeEnviado = nome(enviado.name);
  return (
    nomeEnviado !== "" &&
    nome(existente.name) === nomeEnviado &&
    Math.abs(Number(existente.price) - Number(enviado.price)) < 0.005
  );
}

export function useProducts({
  autoFetch = true,
  onSincronizado,
  semFilaOffline = false,
}: {
  autoFetch?: boolean;
  onSincronizado?: () => void;
  semFilaOffline?: boolean;
} = {}) {
  const onSincronizadoRef = useRef(onSincronizado);
  useEffect(() => {
    onSincronizadoRef.current = onSincronizado;
  });
  const {
    config,
    products: contextProducts,
    loadingProducts: contextLoading,
    catalogoDaRedeAplicado,
    catalogoErro,
    fetchProducts: refreshContext,
  } = useStore();
  // L10 — `user?.id` é o uid de GUARDAR a fila offline (continua certo no
  // tablet offline; `supabase.auth.getSession()` não serviria: sem rede e com
  // o token vencido devolve sessão nula).
  const { isAdmin, user } = useAuth();
  const [localProducts, setLocalProducts] = useState<Product[]>(() => {
    return !autoFetch && isAdmin && cachedAdminProducts
      ? cachedAdminProducts
      : [];
  });
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    const userId = user?.id;
    if (!userId) return;
    const avisar = (donoDaFila: string) => {
      if (donoDaFila === userId) onSincronizadoRef.current?.();
    };
    ouvintesDaSincronizacao.add(avisar);
    return () => {
      ouvintesDaSincronizacao.delete(avisar);
    };
  }, [user?.id]);
  // A conta VIVA, lida de forma síncrona por quem espera algo no meio de um
  // salvar: o `user` de cima fica preso ao render em que o handler nasceu, e
  // outra aba pode ter trocado de conta enquanto ele esperava. Mesmo padrão do
  // `usuarioAtualRef` de `useAddresses`/`useReviews`.
  const usuarioAtualRef = useRef(user?.id);
  useEffect(() => {
    usuarioAtualRef.current = user?.id;
  }, [user?.id]);
  const idDaContaViva = useCallback(() => usuarioAtualRef.current, []);
  const lastLoadId = useRef(0);
  // Quantas listas esta tela já recebeu de uma leitura. A exclusão que falha
  // compara com o valor de quando partiu: se subiu, a lista que está na tela
  // é mais nova (outra categoria, busca ou página) e o retrato guardado antes
  // da exclusão não pode ser posto por cima dela.
  const listasRecebidasRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);

  // Return context products if we are just doing a standard fetch
  const products = autoFetch ? contextProducts : localProducts;
  const currentLoading = autoFetch ? contextLoading : loading;
  const fetchProducts = useCallback(async () => {
    await refreshContext();
  }, [refreshContext]);

  const backupStorageFile = useCallback(
    async (url: string): Promise<string | null> => {
      const desmarcar = marcarOperacaoSensivel("backup-de-imagem-do-produto");
      try {
        if (!url) return null;
        if (url.includes("placehold.co") || url.includes("placeholder"))
          return url;

        const parts = url.split("/public/products/");
        if (parts.length < 2) return url;
        const filePath = decodeURIComponent(parts[1]);

        if (filePath.startsWith("backup/")) return url;

        const fileParts = filePath.split(".");
        const ext = fileParts.pop();
        const baseName = fileParts.join(".");
        const timestamp = Date.now();
        const newFilePath = `backup/${baseName}_${timestamp}.${ext}`;

        // Laudo 0109 (A2): era `.move()` — e URLs de imagem são
        // COMPARTILHADAS no acervo legado (produto duplicado antes de a
        // duplicação copiar arquivos reusava os mesmos caminhos). Mover o
        // arquivo do produto excluído deixava o outro produto apontando
        // para um caminho vazio, sem erro em lugar nenhum. Copiar preserva
        // os dois: o backup ganha a sua cópia, quem compartilhava a URL
        // continua com o arquivo original no lugar.
        const { error } = await supabase.storage
          .from("products")
          .copy(filePath, newFilePath);

        if (error) {
          console.error(
            "[useProducts] Error copying file to backup in storage:",
            error,
            filePath,
            newFilePath,
          );
          return url;
        }
        console.log(
          "[useProducts] Copied storage file to backup:",
          filePath,
          "->",
          newFilePath,
        );
        const {
          data: { publicUrl },
        } = supabase.storage.from("products").getPublicUrl(newFilePath);
        return publicUrl;
      } catch (err) {
        console.error("[useProducts] Failed to backup storage file:", err, url);
        return url;
      } finally {
        desmarcar();
      }
    },
    [],
  );

  // Fetch single product (Optimized for Edit Form)
  const fetchProduct = useCallback(
    async (id: string) => {
      try {
        setLoading(true);

        // Rede "pendurada": sem prazo o formulário ficava no esqueleto cinza
        // para sempre, sem erro. As DUAS consultas em sequência dividem UM
        // prazo (a segunda leva só o que sobrou), e o estouro vira o erro de
        // "não consegui carregar" que a tela já mostra, com Recarregar e Voltar.
        const inicio = Date.now();
        const semResposta = () =>
          erroDeConsultaSemResposta(MENSAGEM_PRODUTO_LEITURA_SEM_RESPOSTA);

        // Use the base table for admins to see 'custo' and other hidden fields
        let pQuery: any;
        if (isAdmin) {
          pQuery = supabase
            .from("vw_produtos_admin")
            .select("*")
            .eq("id", id)
            .is("deleted_at", null)
            .single();
        } else {
          pQuery = supabase
            .from("vw_produtos_public")
            .select("*")
            .eq("id", id)
            .single();
        }

        const { data: p, error: pErr } = await aguardarComPrazo(
          Promise.resolve(pQuery) as Promise<{ data: any; error: any }>,
          PRAZO_DE_LER_O_PRODUTO_MS,
          semResposta,
        );

        // B2 da 2a revisao: PGRST116 e "0 linhas casam" do .single() —
        // produto que de FACTO nao existe ou foi soft-deleted. Sem esta
        // guarda, o pErr ia para o throw e a view dizia "verifique a
        // conexao" para um produto que simplesmente nao esta mais la.
        // O padrao certo ja existia em UserProfileView.tsx:131.
        // 22P02 = o id do link nem e um uuid (link truncado): tambem nao existe.
        if (pErr) {
          const codigoDoErro = (pErr as any).code;
          if (codigoDoErro === "PGRST116" || codigoDoErro === "22P02")
            return null;
          throw pErr;
        }

        const { data: v, error: vErr } = await aguardarComPrazo(
          Promise.resolve(
            supabase.from("product_variants").select("*").eq("product_id", id),
          ),
          Math.max(0, PRAZO_DE_LER_O_PRODUTO_MS - (Date.now() - inicio)),
          semResposta,
        );

        if (vErr) throw vErr;

        const productData = {
          ...(p as any),
          product_variants: v || [],
        };

        if (productData) {
          return mapProductFromDB(productData);
        }
        return null;
      } finally {
        setLoading(false);
      }
    },
    [isAdmin],
  );

  // Load products with pagination and filtering (Admin focus)
  const loadProducts = useCallback(
    async function lerAPagina(
      page = 0,
      pageSize = 10,
      filters?: any,
    ): Promise<{ products: Product[]; total: number } | null> {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      abortControllerRef.current = new AbortController();
      const signal = abortControllerRef.current.signal;

      const loadId = ++lastLoadId.current;
      const versaoNaPartida = versaoDaLista;
      const geracaoAdmin = lerGeracaoDosCachesDeAdmin();

      const busca = textoSemControlesDeDirecao(filters?.search || "").trim();

      try {
        if (!filters?.silent) {
          setLoading(true);
        }
        let data: any[] | null = null;
        let count: number | null = null;

        if (isAdmin) {
          // Use the new optimized get_admin_products_paged RPC
          // Com prazo: rede "pendurada" deixava a lista em "Recarregando…" ou no
          // esqueleto para sempre. Estourou = falha de leitura (`null`), que a
          // tela já mostra como "Erro ao Carregar Produtos" com "Tentar
          // Novamente". Só encerra a ESPERA da tela; a leitura não grava nada.
          const { data: rpcData, error: rpcError } = await aguardarComPrazo(
            callRpcWithRetry<any>(async () => {
              const query = (supabase.rpc as any)("get_admin_products_paged", {
                p_search: busca,
                p_category: filters?.category || "all",
                p_status: filters?.status || "all",
                p_stock: filters?.stock || "all",
                p_page: page,
                p_page_size: pageSize,
              });
              return query.abortSignal(signal);
            }),
            PRAZO_DA_CONSULTA_DO_PAINEL_MS,
            () => erroDeConsultaSemResposta(),
          );

          if (rpcError) throw rpcError;

          if (rpcData) {
            data = rpcData.data || [];
            count = Number(rpcData.total_count) || 0;
          }
        } else {
          // Pagination for public/non-admin flow
          const from = page * pageSize;
          const to = from + pageSize - 1;

          let query = supabase
            .from("vw_produtos_public")
            .select("*", { count: "exact" });

          // Apply Search
          if (busca) {
            query = query.ilike("nome", `%${busca}%`);
          }

          // Apply Status
          if (filters?.status === "active") {
            query = query.eq("ativo", true);
          } else if (filters?.status === "inactive") {
            query = query.eq("ativo", false);
          }

          // Apply Stock
          if (filters?.stock === "low") {
            // PostgREST não compara coluna com coluna: aqui só cabe o limiar
            // padrão, sem o `estoque_minimo` do produto. Hoje NENHUM chamador
            // passa `stock: "low"` (ramo morto aqui): a RPC admin
            // `get_admin_products_paged` já filtra "low" pela regra única
            // `estoque_efetivo <= COALESCE(estoque_minimo, 5)` (migration
            // 20261213000000). Se um filtro "Estoque baixo" for exposto na loja
            // por este caminho, ele também precisa dessa regra.
            query = query.lte("estoque", LIMIAR_PADRAO_DE_ESTOQUE);
          }

          // Apply Category
          if (filters?.category) {
            query = query.eq("categoria", filters.category);
          }

          query = query.abortSignal(signal);

          const {
            data: fetchData,
            error: fetchError,
            count: fetchCount,
          } = await query
            .order("data_cadastro", { ascending: false })
            .range(from, to);

          if (fetchError) throw fetchError;

          if (fetchData && fetchData.length > 0) {
            // Fetch variants for these products
            const productIds = (fetchData as any[])
              .map((p: any) => p.id)
              .filter((id) => id !== null) as string[];
            const { data: variants, error: varError } = await supabase
              .from("product_variants")
              .select("*")
              .in("product_id", productIds)
              .abortSignal(signal);

            if (varError) {
              console.error("[useProducts] Error fetching variants:", varError);
            }

            // Merge variants into products
            data = (fetchData as any[]).map((p: any) => {
              const merged = Object.assign({}, p);
              merged.product_variants =
                variants?.filter((v) => v.product_id === p.id) || [];
              return merged;
            });
          } else {
            data = fetchData;
          }
          count = fetchCount;
        }

        if (isAdmin && geracaoAdmin !== lerGeracaoDosCachesDeAdmin()) {
          return null;
        }

        if (data) {
          if (loadId !== lastLoadId.current) return null;
          // Uma gravação mexeu na lista com esta leitura no ar: a resposta pode
          // ser anterior a ela e desfaria o que ela gravou. Descarta e relê.
          if (versaoNaPartida !== versaoDaLista) {
            return lerAPagina(page, pageSize, filters);
          }
          const mappedProducts = (data as any[]).map((item: any) =>
            mapProductFromDB(item),
          );
          listasRecebidasRef.current++;
          setLocalProducts(mappedProducts);
          // Leitura filtrada (estoque, situação, busca ou categoria) não vira a
          // cópia que a tela Produtos desenha enquanto carrega e usa sem rede:
          // a cópia é a lista SEM filtro, e o caminho sem rede acima só a
          // devolve a quem pediu a lista sem filtro.
          if (
            !autoFetch &&
            isAdmin &&
            !filters?.stock &&
            !filters?.status &&
            !busca &&
            (!filters?.category || filters.category === "all")
          ) {
            cachedAdminProducts = mappedProducts;
            cachedAdminProductsTotal = count || 0;
            cachedAdminProductsPagina = page;
            cachedAdminProductsTamanho = pageSize;
          }
          return {
            products: mappedProducts,
            total: count || 0,
          };
        }
        return { products: [], total: 0 };
      } catch (err: any) {
        if (
          err?.name === "AbortError" ||
          err?.message === "Fetch is aborted" ||
          err?.message?.includes("aborted") ||
          (isAdmin && geracaoAdmin !== lerGeracaoDosCachesDeAdmin())
        ) {
          return null;
        }
        // Leitura velha que estourou o prazo depois de uma mais nova ter
        // vencido: o aviso seria sobre uma lista que já não importa.
        if (ehConsultaSemResposta(err) && loadId !== lastLoadId.current) {
          return null;
        }
        console.error("Error loading products:", err);
        if (typeof navigator !== "undefined" && !navigator.onLine) {
          // A cópia guardada é a lista SEM filtro: só responde a quem pediu a
          // lista sem filtro. Com estoque, situação, busca ou categoria ela
          // mostraria produtos que o filtro não deixaria passar; `null` faz a
          // tela dizer que não deu para buscar.
          const filtrou = (v: unknown) => !!v && v !== "all";
          const pediuFiltro =
            filtrou(filters?.stock) ||
            filtrou(filters?.status) ||
            !!busca ||
            filtrou(filters?.category);
          if (
            isAdmin &&
            cachedAdminProducts &&
            !pediuFiltro &&
            page === cachedAdminProductsPagina &&
            pageSize === cachedAdminProductsTamanho
          ) {
            listasRecebidasRef.current++;
            setLocalProducts(cachedAdminProducts);
            return {
              products: cachedAdminProducts,
              total: cachedAdminProductsTotal,
            };
          }
        } else if (!filters?.silent) {
          toast.error("Erro ao listar produtos");
        }
        return null;
      } finally {
        if (loadId === lastLoadId.current) setLoading(false);
      }
    },
    [isAdmin, autoFetch],
  );

  // Lista "Sem custo" da tela Produtos. A lista do painel é paginada no
  // servidor e `get_admin_products_paged` não filtra por custo: para a lista
  // ser COMPLETA (e bater com o número do selo, que o banco conta no catálogo
  // inteiro) percorre todas as páginas dos produtos ativos e filtra aqui com a
  // regra do selo. NÃO mexe em `products` (a página normal fica como está) e
  // devolve `null` em qualquer falha — nunca uma lista pela metade como se
  // fosse completa. Se o total do catálogo mudar entre duas páginas (produto
  // apagado/cadastrado no meio desloca as linhas e pularia uma), refaz a
  // leitura desde a página 0, até 3 varreduras. Uma busca mais nova (desta ou de `loadProducts`) vence:
  // a resposta velha é descartada.
  const loadProductsSemCusto = useCallback(
    async (filters?: {
      search?: string;
      category?: string;
      silent?: boolean;
    }) => {
      if (abortControllerRef.current) abortControllerRef.current.abort();
      abortControllerRef.current = new AbortController();
      const signal = abortControllerRef.current.signal;
      const loadId = ++lastLoadId.current;
      const geracaoAdmin = lerGeracaoDosCachesDeAdmin();
      const TAMANHO_DA_PAGINA = 200;
      const LIMITE_DE_PAGINAS = 50;
      const VARREDURAS_MAXIMAS = 3;
      const busca = textoSemControlesDeDirecao(filters?.search || "").trim();
      try {
        if (!isAdmin) throw new Error("lista de custo é só do painel");
        if (!filters?.silent) setLoading(true);
        // Por id: um cadastro no meio da leitura pode repetir uma linha.
        let semCusto = new Map<string, Product>();
        let terminou = false;
        let estavel = false;
        for (
          let varredura = 0;
          varredura < VARREDURAS_MAXIMAS && !estavel;
          varredura++
        ) {
          semCusto = new Map<string, Product>();
          terminou = false;
          let totalDaPrimeira: number | null = null;
          let mudou = false;
          for (let pagina = 0; pagina < LIMITE_DE_PAGINAS; pagina++) {
            // Com prazo POR PÁGINA, como `loadProducts`: rede "pendurada" deixava
            // "Procurando os produtos sem custo…" para sempre, sem erro e sem
            // "Tentar Novamente". Estourou = falha de leitura (cai no `catch`:
            // `null` + aviso). Só encerra a ESPERA da tela; a leitura não grava nada.
            const { data, error } = await aguardarComPrazo(
              callRpcWithRetry<any>(async () =>
                (supabase.rpc as any)("get_admin_products_paged", {
                  p_search: busca,
                  p_category: filters?.category || "all",
                  p_status: "active",
                  p_stock: "all",
                  p_page: pagina,
                  p_page_size: TAMANHO_DA_PAGINA,
                }).abortSignal(signal),
              ),
              PRAZO_DA_CONSULTA_DO_PAINEL_MS,
              () => erroDeConsultaSemResposta(),
            );
            if (geracaoAdmin !== lerGeracaoDosCachesDeAdmin()) return null;
            if (error) throw error;
            if (loadId !== lastLoadId.current) return null;
            if (!data || !Array.isArray(data.data)) {
              throw new Error("resposta sem lista de produtos");
            }
            const total = Number(data.total_count) || 0;
            if (totalDaPrimeira === null) totalDaPrimeira = total;
            else if (total !== totalDaPrimeira) {
              mudou = true;
              break;
            }
            for (const linha of data.data) {
              const produto = mapProductFromDB(linha);
              if (produtoSemCustoEmEstoque(produto)) {
                semCusto.set(produto.id, produto);
              }
            }
            if (
              data.data.length === 0 ||
              (pagina + 1) * TAMANHO_DA_PAGINA >= total
            ) {
              terminou = true;
              break;
            }
          }
          estavel = !mudou;
        }
        if (geracaoAdmin !== lerGeracaoDosCachesDeAdmin()) return null;
        if (!estavel)
          throw new Error("catálogo mudou durante a leitura, tente de novo");
        if (!terminou)
          throw new Error("catálogo maior que o limite de leitura");
        return { products: [...semCusto.values()], total: semCusto.size };
      } catch (err: any) {
        if (
          err?.name === "AbortError" ||
          err?.message === "Fetch is aborted" ||
          err?.message?.includes("aborted") ||
          geracaoAdmin !== lerGeracaoDosCachesDeAdmin()
        ) {
          return null;
        }
        console.error("Error loading products without cost:", err);
        if (loadId === lastLoadId.current && !filters?.silent)
          toast.error("Erro ao listar produtos");
        return null;
      } finally {
        if (loadId === lastLoadId.current) setLoading(false);
      }
    },
    [isAdmin],
  );

  // We rely on the context for autoFetch now
  useEffect(() => {
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, []);

  // Synchronize queued offline updates when coming back online
  useEffect(() => {
    if (typeof window === "undefined") return;
    // L10 — a fila offline é por usuário (`<fila>:<uid>`): sem sessão não há
    // fila de ninguém para enviar. Quando a autenticação terminar de carregar,
    // `user?.id` muda e este efeito roda de novo (retentativa ao autenticar).
    const userId = user?.id;
    if (!userId) return;
    // L10 — a fila ANTIGA (chave sem `:<uid>`, anterior a este desenho) só
    // passa para a chave de um admin CONFIRMADO (`isAdmin` vem da RPC
    // `is_admin`). Para cliente ou sessão não confirmada ela fica intocada: a
    // atualização de produto por não-admin dá 0 linhas SEM erro, e o envio a
    // contaria como sincronizada e a apagaria.
    if (isAdmin) {
      try {
        migrarFilaLegada(
          CHAVE_BASE_DA_FILA_DE_PRODUTOS,
          userId,
          (item) => (item as { id?: string } | null)?.id,
        );
      } catch (erroDeMigracao) {
        console.error(
          "[Offline Sync] Não foi possível migrar a fila de produtos antiga:",
          erroDeMigracao,
        );
      }
    }
    // O temporizador de 1 s morre com a tela (ou com a troca de usuário): sem
    // isto ele disparava DEPOIS da saída, contra uma sessão que já não é a
    // dona da fila.
    const timersPendentes = new Set<ReturnType<typeof setTimeout>>();
    // Token vencido na volta da rede: a passada para por erro de REDE ao ler a
    // sessão e nada a refaria (o supabase-js só renova ~1 min depois). O
    // religador espera o aviso de sessão renovada do MESMO usuário e agenda
    // uma passada silenciosa -- só quando a passada parou por rede.
    const chaveDaFila = chaveDoUsuario(CHAVE_BASE_DA_FILA_DE_PRODUTOS, userId);
    const religador = criarReligadorDaFila(userId, () => agendarPassada(true));
    // Servidor 500/estouro de tempo com a rede estável: nenhum `online` novo
    // viria, e a edição ficava na fila até recarregar a página. O recuo marca a
    // nova passada (30 s, 2 min, 10 min) enquanto houver item devolvido.
    const recuo = criarRecuoDaFila(() => agendarPassada(true));
    let encerrado = false;
    const agendarPassada = (silenciosa: boolean) => {
      if (encerrado) return;
      const timer = setTimeout(() => {
        timersPendentes.delete(timer);
        const geracaoAdmin = lerGeracaoDosCachesDeAdmin();
        const sync = syncOfflineUpdates(userId, silenciosa, () =>
          agendarPassada(true),
        );
        sync.then((synced) => {
          religador.aoFimDaPassada(paradasPelaRede.has(chaveDaFila));
          recuo.aoFimDaPassada(falhasPassageirasDaFila.has(chaveDaFila));
          if (synced || versoesAposSincronizar.size > 0) {
            const versoes = new Map(versoesAposSincronizar);
            versoesAposSincronizar.clear();
            if (
              versoes.size > 0 &&
              geracaoAdmin === lerGeracaoDosCachesDeAdmin()
            ) {
              const comVersao = (lista: Product[]) =>
                lista.map((p) => {
                  const nova = versoes.get(p.id);
                  return nova ? { ...p, updatedAt: nova } : p;
                });
              if (cachedAdminProducts) {
                cachedAdminProducts = comVersao(cachedAdminProducts);
              }
              setLocalProducts((prev) => comVersao(prev));
            }
            refreshContext().catch(() => {});
            // Quem desenha a lista conhece a página e os filtros atuais.
            // Não comece outra leitura aqui: ela cancelaria a leitura da tela.
            for (const avisar of ouvintesDaSincronizacao) avisar(userId);
          }
        });
      }, 1000);
      timersPendentes.add(timer);
    };
    const handleOnlineSync = () => agendarPassada(false);

    window.addEventListener("online", handleOnlineSync);
    if (navigator.onLine) {
      handleOnlineSync();
    }
    return () => {
      encerrado = true;
      window.removeEventListener("online", handleOnlineSync);
      religador.encerrar();
      recuo.encerrar();
      for (const timer of timersPendentes) clearTimeout(timer);
      timersPendentes.clear();
    };
  }, [refreshContext, isAdmin, user?.id]);

  const getProductById = useCallback(
    (id: string) => {
      return products.find((p) => p.id === id);
    },
    [products],
  );

  const addProduct = useCallback(
    async (
      productData: Omit<Product, "id" | "createdAt" | "rating" | "reviewCount">,
      // `avisarSucesso: false` = quem chama dá o próprio aviso de sucesso (a
      // duplicação diz "Produto Duplicado"): sem isto saíam dois avisos. O aviso
      // de FALHA nunca se cala.
      //
      // `aoTrocarOIdDoFormulario`: avisa quem chama que o ID do formulário foi
      // trocado por um novo (o antigo era de outra ficha). Vem ANTES da nova
      // tentativa, para o rascunho já guardar o ID certo se a resposta se perder.
      opcoes?: {
        avisarSucesso?: boolean;
        idDoFormulario?: string;
        aoTrocarOIdDoFormulario?: (idNovo: string) => void;
      },
    ): Promise<
      | (Product & {
          recuperadoAposConflito?: true;
          variantesNaoSalvas?: { motivo: string | null; semResposta?: boolean };
          ativacaoNaoConfirmada?: { semResposta: boolean };
        })
      | undefined
    > => {
      if (!isAdmin) {
        toast.error("Permissão negada");
        return;
      }
      const geracaoAdmin = lerGeracaoDosCachesDeAdmin();
      try {
        // TruthGate: modo `create` exige nome, preço e estoque presentes —
        // num patch a ausência significa "não mexe", na criação significa
        // produto incompleto entrando no catálogo.
        TruthGate.verifyProductAxiom(productData, { mode: "create" });

        // As variantes são validadas ANTES do insert do produto: se uma delas
        // violar um axioma depois que o produto já entrou, sobra um produto
        // órfão sem variante nenhuma no banco.
        const variantes = productData.variants ?? [];
        for (const variant of variantes) {
          TruthGate.verifyVariantAxiom(variant, {
            costPrice: productData.costPrice,
          });
        }

        // O mesmo raciocínio vale para o SKU da variação, que é único na loja
        // inteira: confere ANTES do insert do produto (ver
        // `conferirSkusDasVariacoes`), para um SKU repetido não deixar um
        // produto sem grade no catálogo.
        const recusaDeSku = await conferirSkusDasVariacoes(variantes);
        if (recusaDeSku) throw new RecusaDoCadastroDeProduto(recusaDeSku);

        // O prazo solta a tela, não cancela o INSERT. O mesmo formulário
        // pode tentar de novo, mas sempre com a mesma chave primária.
        const idDoFormulario = opcoes?.idDoFormulario;
        const gravarFicha = (id: string | undefined) =>
          aguardarComPrazo(
            Promise.resolve(
              supabase
                .from("vw_produtos_admin")
                .insert({
                  ...(id ? { id } : {}),
                  nome: productData.name,
                  descricao: productData.description,
                  preco_venda: productData.price,
                  // null = sem custo medido, 0 = custo zero de propósito (a
                  // migration 20261024000000 derrubou o NOT NULL de produtos.custo).
                  // O `|| 0` daqui fundia os dois — era a origem da ambiguidade do
                  // achado 8 (gatilho em AdminProductsView, hasCost).
                  custo: productData.costPrice ?? null,
                  preco_original: productData.originalPrice,
                  estoque: productData.stock,
                  // `undefined` fica de fora (o banco aplica o padrão da coluna);
                  // `null` e zero vão como estão.
                  ...(productData.estoqueMinimo !== undefined
                    ? { estoque_minimo: productData.estoqueMinimo }
                    : {}),
                  categoria: productData.category,
                  imagem_url: productData.images[0] || null,
                  imagem_urls: productData.images,
                  // Nunca aparece na loja antes de a grade entrar.
                  ativo: variantes.length === 0 && productData.isActive,
                  is_bestseller: productData.isBestseller,
                  frete_gratis: productData.freeShipping,
                  meta_title: productData.metaTitle,
                  meta_description: productData.metaDescription,
                  tags: productData.tags || [],
                  codigo: productData.sku || null,
                  codigo_barras: productData.codigoBarras || null,
                  sold: 0,
                  peso_kg: productData.weightKg,
                  largura_cm: productData.widthCm,
                  altura_cm: productData.heightCm,
                  comprimento_cm: productData.lengthCm,
                } as any)
                .select()
                .single(),
            ),
            PRAZO_DE_GRAVAR_O_PRODUTO_MS,
            () => erroDeConsultaSemResposta(MENSAGEM_PRODUTO_NOVO_SEM_RESPOSTA),
          );
        let { data, error } = await gravarFicha(idDoFormulario);

        let recuperado: Product | null = null;
        if (error) {
          if (
            idDoFormulario &&
            error.code === "23505" &&
            error.message.includes('"produtos_pkey"')
          ) {
            const existente = await fetchProduct(idDoFormulario);
            if (existente && ehAMesmaCriacao(existente, productData)) {
              recuperado = existente;
            } else {
              // O ID do rascunho é de uma ficha que não é ESTA criação: ela foi
              // apagada (o banco guarda a linha e segue recusando o ID, e a
              // releitura não a vê) ou é de outro produto (a lojista digitou por
              // cima de um rascunho velho). Reconhecê-la sobrescreveria o que já
              // existe; insistir no ID travaria o cadastro. ID novo, UMA vez.
              const idNovo = gerarUuidV4();
              opcoes?.aoTrocarOIdDoFormulario?.(idNovo);
              ({ data, error } = await gravarFicha(idNovo));
            }
          }
          if (!recuperado && error) throw error;
        }

        const produto = recuperado ?? (data ? mapProductFromDB(data) : null);
        if (produto) {
          let newProduct = produto;
          // Em reenvio, só termine uma ficha nascida desligada e sem grade.
          // Nunca regrave seus dados nem repita variações que já estão no banco.
          const inserirGrade =
            variantes.length > 0 &&
            (!recuperado ||
              (recuperado.isActive === false &&
                recuperado.variants?.length === 0));
          let ativacaoNaoConfirmada: { semResposta: boolean } | undefined;
          // Quando a grade falha, quem chamou precisa saber (o produto existe,
          // mas está sem variação) para NÃO dar "Salvo" nem sair da tela, e
          // para tentar de novo SEM criar outro produto.
          // `semResposta`: o prazo estourou e NÃO se sabe se as variações
          // entraram (a tela não pode dizer que "não foram salvas").
          let gradeNaoSalva:
            | { motivo: string | null; semResposta?: boolean }
            | undefined;

          if (inserirGrade) {
            const variantsToInsert = variantes.map((v) => ({
              product_id: produto.id,
              name: v.name,
              value: v.value,
              sku: v.sku || null,
              codigo_barras: v.codigoBarras || null,
              stock_increment: v.stockIncrement,
              // Mesmo `?? null` do upsertVariants (laudo 0109, A1).
              price_override: v.priceOverride ?? null,
              active: v.active,
              image_url: v.imageUrl || null,
            }));
            // A grade tem prazo: o produto JÁ existe (temos o id) e, sem
            // resposta, não se sabe se as variações entraram. Estourar NÃO pode
            // virar erro do cadastro: a tela perderia o id e o "Publicar"
            // criaria o produto de novo. Vira o mesmo retorno de "grade não
            // salva" que a recusa do banco já usa (a tela leva à edição dele e
            // move o rascunho), só que dizendo a verdade: não se sabe.
            let insertedVariants: unknown[] | null = null;
            let varErr: unknown = null;
            let gradeSemResposta = false;
            try {
              const resposta = await aguardarComPrazo(
                Promise.resolve(
                  supabase
                    .from("product_variants")
                    .insert(variantsToInsert)
                    .select(),
                ),
                PRAZO_DE_GRAVAR_O_PRODUTO_MS,
                () =>
                  erroDeConsultaSemResposta(
                    MENSAGEM_PRODUTO_NOVO_GRADE_SEM_RESPOSTA,
                  ),
              );
              insertedVariants = resposta.data;
              varErr = resposta.error;
              gradeSemResposta =
                resposta.status === 0 ||
                resposta.status >= 500 ||
                (!varErr && insertedVariants?.length !== variantes.length);
            } catch (erroDaGrade) {
              gradeSemResposta = true;
              varErr = erroDaGrade;
            }

            if (gradeSemResposta) {
              console.error("Variants on creation sem resposta:", varErr);
              gradeNaoSalva = {
                motivo: MENSAGEM_PRODUTO_NOVO_GRADE_SEM_RESPOSTA,
                semResposta: true,
              };
              toast.error(MENSAGEM_PRODUTO_NOVO_GRADE_SEM_RESPOSTA, {
                duration: 30000,
              });
            } else if (varErr) {
              console.error("Error adding variants on creation:", varErr);
              // Laudo 0109 (A3): o erro era só console — a tela dizia
              // "Produto cadastrado com sucesso!" e o produto nascia SEM a
              // grade que o lojista digitou, sem aviso nenhum. O aviso diz o
              // que aconteceu e o caminho de conserto (o produto existe; as
              // variações é que precisam ser salvas de novo).
              // Quando a recusa tem nome conhecido (SKU repetido, código de
              // barras repetido, sessão vencida...), a frase vai junto: sem
              // o motivo a lojista cadastra de novo a mesma grade e bate na
              // mesma parede.
              const motivo = traduzirRecusaConhecida(varErr);
              gradeNaoSalva = { motivo };
              toast.error(
                `O produto foi criado, mas as VARIAÇÕES não foram salvas.${
                  motivo ? ` ${motivo}` : ""
                } Ele está desligado. Abra "${recuperado?.name ?? productData.name}" e cadastre as variações de novo.`,
                { duration: 10000 },
              );
            } else if (insertedVariants) {
              newProduct.variants = (insertedVariants as any[]).map((v) => ({
                id: v.id,
                productId: v.product_id,
                name: v.name,
                value: v.value,
                sku: v.sku || undefined,
                codigoBarras: v.codigo_barras || undefined,
                stockIncrement: v.stock_increment,
                priceOverride: v.price_override,
                active: v.active,
                imageUrl: v.image_url || undefined,
              }));

              if (productData.isActive) {
                // A confirmação da grade vem ANTES da única escrita que põe
                // a ficha na loja. Rejeição não deixa ficha ativa sem opções.
                try {
                  const resposta = await aguardarComPrazo(
                    Promise.resolve(
                      supabase
                        .from("vw_produtos_admin")
                        .update({ ativo: true })
                        .eq("id", produto.id)
                        .eq("ativo", false)
                        .is("deleted_at", null)
                        .select()
                        .single(),
                    ),
                    PRAZO_DE_GRAVAR_O_PRODUTO_MS,
                    () => erroDeConsultaSemResposta(),
                  );
                  if (resposta.error || !resposta.data) {
                    console.error(
                      "Error activating product with variants:",
                      resposta.error,
                    );
                    ativacaoNaoConfirmada = {
                      semResposta:
                        !resposta.error ||
                        resposta.status === 0 ||
                        resposta.status >= 500 ||
                        resposta.error.code === "PGRST116",
                    };
                  } else {
                    newProduct = {
                      ...mapProductFromDB(resposta.data),
                      variants: newProduct.variants,
                    };
                  }
                } catch (erroAoAtivar) {
                  console.error(
                    "Error activating product with variants:",
                    erroAoAtivar,
                  );
                  ativacaoNaoConfirmada = { semResposta: true };
                }
              }
            }
          }

          versaoDaLista++;
          if (!recuperado && geracaoAdmin === lerGeracaoDosCachesDeAdmin()) {
            if (cachedAdminProducts) {
              cachedAdminProducts = [newProduct, ...cachedAdminProducts];
              cachedAdminProductsTotal += 1;
            }
            setLocalProducts((prev) => [newProduct, ...prev]);
          }
          if (geracaoAdmin === lerGeracaoDosCachesDeAdmin()) {
            clearAnalyticsCache();
          }
          // O produto JÁ está criado: reler o catálogo não pode segurar o
          // botão nem, se falhar, virar "não consegui cadastrar".
          await esperarOQueSobraDepoisDeGravar(() => refreshContext());
          // Não dizer "sucesso" em cima do aviso de variação falha (laudo
          // 0109, A3): dois toasts com mensagens opostas na mesma tela é o
          // ruído que ensina o lojista a ignorar os dois.
          if (
            !gradeNaoSalva &&
            !ativacaoNaoConfirmada &&
            !recuperado &&
            opcoes?.avisarSucesso !== false
          ) {
            toast.success("Produto cadastrado com sucesso!");
          }
          return {
            ...newProduct,
            ...(recuperado ? { recuperadoAposConflito: true as const } : {}),
            ...(gradeNaoSalva ? { variantesNaoSalvas: gradeNaoSalva } : {}),
            ...(ativacaoNaoConfirmada ? { ativacaoNaoConfirmada } : {}),
          };
        }
      } catch (err: any) {
        console.error("Error adding product:", err);
        avisarFalhaDoProduto(err, "cadastrar");
        throw err;
      }
    },
    [fetchProduct, isAdmin, refreshContext],
  );

  const updateProduct = useCallback(
    async (
      id: string,
      updates: Partial<Product>,
      conferenciaDeVersao?: { baseUpdatedAt?: string },
    ) => {
      if (!isAdmin) {
        toast.error("Permissão negada");
        return;
      }
      const geracaoAdmin = lerGeracaoDosCachesDeAdmin();

      if (typeof navigator !== "undefined" && !navigator.onLine) {
        if (semFilaOffline) {
          toast.error(
            "Sem conexão: o produto não foi salvo. Suas alterações continuam nesta tela.",
          );
          return;
        }
        // L10 — a fila é por dono (`products_offline_updates_queue:<uid>`).
        // Sem usuário identificado não há de quem ser a alteração: recusa
        // ANTES de pintar ou guardar qualquer coisa (um item sem dono seria
        // enviado por quem entrasse depois).
        if (!user?.id) {
          toast.error(
            "Sem conexão e sem sessão confirmada neste aparelho. A alteração não foi guardada — entre na conta e tente de novo.",
          );
          return;
        }
        const chaveDaFila = chaveDoUsuario(
          CHAVE_BASE_DA_FILA_DE_PRODUTOS,
          user.id,
        );
        let oldProduct: Product | null | undefined = products.find(
          (p) => p.id === id,
        );
        if (!oldProduct) {
          try {
            oldProduct = await fetchProduct(id);
          } catch {
            oldProduct = null;
          }
        }
        const optimisticProduct = oldProduct
          ? { ...oldProduct, ...updates }
          : null;

        // TruthGate: valida antes de enfileirar — o item da fila é escrito
        // direto em `produtos` no sync. Valida a entidade mesclada, e não o
        // patch, para que margem e estoque sejam checados contra os valores
        // reais do produto e não contra os campos ausentes do update.
        try {
          TruthGate.verifyProductAxiom(
            produtoParaConferir(oldProduct, updates),
          );
        } catch (err: any) {
          console.error("[useProducts] Offline validation failed:", err);
          toast.error(mensagemAmigavelErroProduto(err, "atualizar"));
          throw err;
        }

        // Sem a versão-base não há como provar, na volta da rede, que a edição
        // não sobrescreve uma mais nova: recusa agora, em vez de aceitar e
        // descartar depois.
        let baseJaGuardada: unknown;
        try {
          const guardada = JSON.parse(
            localStorage.getItem(chaveDaFila) || "[]",
          ) as { id: string; baseUpdatedAt?: unknown }[];
          baseJaGuardada = guardada.find(
            (item) => item.id === id,
          )?.baseUpdatedAt;
        } catch {
          baseJaGuardada = undefined;
        }
        if (typeof baseJaGuardada !== "string" && !oldProduct?.updatedAt) {
          toast.error(
            "Sem conexão e a versão atual deste produto não está neste aparelho. A alteração não foi guardada — conecte-se e tente de novo.",
          );
          return;
        }

        try {
          // A fila lida e reescrita é a do USUÁRIO que grava: juntar as
          // alterações do mesmo produto acontece dentro dela, e o que outro
          // usuário deixou pendente nem é lido (não vaza para este item).
          // Valida e grava no storage ANTES da mutação otimista: se a fila
          // estiver corrompida ou a cota estourar, a tela não mente que salvou
          // e não cai no caminho online estando sem rede.
          const queueStr = localStorage.getItem(chaveDaFila);
          const queue = queueStr === null ? [] : JSON.parse(queueStr);
          if (!Array.isArray(queue)) {
            throw new Error("Fila offline de produtos inválida.");
          }
          const cleanQueue = queue.filter((item: any) => item?.id !== id);
          const existingItem = queue.find((item: any) => item?.id === id);
          const mergedUpdates = existingItem
            ? { ...existingItem.updates, ...updates }
            : updates;

          cleanQueue.push({
            id,
            updates: mergedUpdates,
            // Reeditar funde os patches, mas mantém a base da PRIMEIRA
            // edição. Item legado continua sem base, por segurança.
            baseUpdatedAt: existingItem
              ? existingItem.baseUpdatedAt
              : oldProduct?.updatedAt,
            // O valor que a tela via de cada campo editado: na volta da rede,
            // uma venda que avançou a versão sem mexer nestes campos não
            // derruba a edição (`conflito-da-edicao-offline.ts`).
            baseCampos: baseDosCamposEditados(
              oldProduct,
              mergedUpdates,
              existingItem?.baseCampos,
            ),
            productName: existingItem
              ? existingItem.productName
              : oldProduct?.name || updates.name || id,
            timestamp: Date.now(),
          });
          localStorage.setItem(chaveDaFila, JSON.stringify(cleanQueue));

          if (
            optimisticProduct &&
            geracaoAdmin === lerGeracaoDosCachesDeAdmin()
          ) {
            versaoDaLista++;
            cachedAdminProducts = cachedAdminProducts
              ? cachedAdminProducts.map((p) =>
                  p.id === id ? optimisticProduct : p,
                )
              : null;
            setLocalProducts((prev) =>
              prev.map((p) => (p.id === id ? optimisticProduct : p)),
            );
          }

          toast.info("Alteração guardada offline.", {
            description:
              "Será sincronizada com o servidor quando reestabelecer conexão.",
          });

          return optimisticProduct;
        } catch (err) {
          console.error("[useProducts] Error queuing offline update:", err);
          toast.error(
            "Não foi possível guardar a alteração offline neste aparelho. Tente novamente com conexão.",
          );
          return undefined;
        }
      }

      try {
        // TruthGate: valida a entidade MESCLADA, não o patch. Validando só o
        // patch, baixar o preço abaixo do custo já gravado não gerava nem
        // aviso, porque `costPrice` não vem no update.
        const currentProduct = products.find((p) => p.id === id);
        TruthGate.verifyProductAxiom(
          produtoParaConferir(currentProduct, updates),
        );

        let oldImages: string[] = [];
        if (updates.images !== undefined) {
          const oldProduct = currentProduct || (await fetchProduct(id));
          oldImages = oldProduct?.images || [];
        }

        if (conferenciaDeVersao && !conferenciaDeVersao.baseUpdatedAt) {
          throw new RecusaDoCadastroDeProduto(
            "Não consegui conferir a versão do produto. Recarregue o produto antes de salvar de novo.",
          );
        }

        const dbUpdates = atualizacoesDoProdutoParaBanco(updates);

        // `deleted_at IS NULL`: a view não filtra os excluídos, e sem isto o
        // UPDATE "dava certo" num produto que outro aparelho já excluiu
        // (voltava "atualizado" e, ao ativar, o excluído ficava ativo). O
        // mesmo filtro da fila offline (`sincronizarFilaDoUsuario`).
        let gravacao = (supabase.from("vw_produtos_admin") as any)
          .update(dbUpdates)
          .eq("id", id)
          .is("deleted_at", null);
        // A mesma comparação atômica da fila offline. A versão vem da
        // abertura do formulário, sem Date/ISO (preserva microssegundos).
        if (conferenciaDeVersao) {
          gravacao = gravacao.eq(
            "ultima_atualizacao",
            conferenciaDeVersao.baseUpdatedAt,
          );
        }
        const retorno = gravacao.select(`
          *,
          product_variants(*)
        `);
        // Com prazo: o UPDATE pendurado deixava o botão em "Salvando…" para
        // sempre. Estourou: não se sabe se gravou. Repetir é seguro — sem
        // conferência o UPDATE é o mesmo; com ela, se o primeiro gravou, a
        // versão mudou e a segunda tentativa recarrega o produto em vez de
        // sobrescrever.
        const { data, error } = await aguardarComPrazo(
          Promise.resolve(
            conferenciaDeVersao ? retorno.maybeSingle() : retorno.single(),
          ) as Promise<{ data: any; error: any }>,
          PRAZO_DE_GRAVAR_O_PRODUTO_MS,
          () => erroDeConsultaSemResposta(MENSAGEM_PRODUTO_EDICAO_SEM_RESPOSTA),
        );

        // Nenhuma linha casou: ou o produto foi excluído em outro aparelho, ou
        // (só com conferência) a versão mudou. `.single()` devolve isso como
        // PGRST116; `.maybeSingle()`, como `data` nulo. Quem diz qual dos dois
        // é a releitura por id (que não enxerga excluído); se ela própria
        // falhar, nada se afirma sobre exclusão e segue a recusa de antes.
        const nenhumaLinha =
          (!error && !data) ||
          (error as { code?: unknown } | null)?.code === "PGRST116";
        if (nenhumaLinha) {
          let produtoAtual: Product | null | undefined;
          try {
            produtoAtual = await fetchProduct(id);
          } catch {
            produtoAtual = undefined;
          }
          if (produtoAtual === null) {
            throw new RecusaDoCadastroDeProduto(MSG_PRODUTO_EXCLUIDO);
          }
          if (conferenciaDeVersao && !error) {
            const gravavaPreco =
              dbUpdates.preco_venda !== undefined ||
              dbUpdates.custo !== undefined ||
              dbUpdates.preco_original !== undefined;
            throw Object.assign(
              new RecusaDoCadastroDeProduto(
                gravavaPreco
                  ? "Outra pessoa alterou este produto depois que você abriu. Recarregue e confira o preço antes de salvar."
                  : "Este produto foi alterado em outro aparelho enquanto você editava (estoque ou fotos). Os dados foram recarregados; confira e salve de novo.",
              ),
              { produtoAtual: produtoAtual ?? null },
            );
          }
        }
        if (error) throw error;

        if (data) {
          const updatedProduct = mapProductFromDB(data);

          versaoDaLista++;
          if (geracaoAdmin === lerGeracaoDosCachesDeAdmin()) {
            cachedAdminProducts = cachedAdminProducts
              ? cachedAdminProducts.map((p) =>
                  p.id === id ? updatedProduct : p,
                )
              : null;
            setLocalProducts((prev) =>
              prev.map((p) => (p.id === id ? updatedProduct : p)),
            );
            clearAnalyticsCache();
          }
          // A gravação JÁ deu certo: copiar para o backup a foto removida (uma
          // de cada vez) e reler o catálogo não seguram o botão além do prazo.
          await esperarOQueSobraDepoisDeGravar(async () => {
            if (updates.images !== undefined) {
              const newImages = updates.images;
              const removedImages = oldImages.filter(
                (img) => !newImages.includes(img),
              );
              for (const img of removedImages) {
                await backupStorageFile(img);
              }
            }
            await refreshContext();
          });
          toast.success("Produto atualizado!");
          return updatedProduct;
        }
      } catch (err: any) {
        console.error("Error updating product:", err);
        avisarFalhaDoProduto(err, "atualizar");
        throw err;
      }
    },
    [
      isAdmin,
      products,
      refreshContext,
      backupStorageFile,
      fetchProduct,
      user?.id,
      semFilaOffline,
    ],
  );

  const salvarProdutoComGrade = useCallback(
    async (
      id: string,
      updates: Partial<Product>,
      {
        baseUpdatedAt,
        variantes,
        apagar,
      }: { baseUpdatedAt?: string; variantes: Array<any>; apagar: string[] },
    ) => {
      if (!isAdmin) {
        toast.error("Permissão negada");
        return;
      }
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        toast.error(
          "Sem conexão: o produto não foi salvo. Suas alterações continuam nesta tela.",
        );
        return;
      }
      const geracaoAdmin = lerGeracaoDosCachesDeAdmin();

      let gradeGravada = false;
      try {
        const atual =
          products.find((p) => p.id === id) || (await fetchProduct(id));
        const mesclado = atual ? { ...atual, ...updates } : updates;
        TruthGate.verifyProductAxiom(produtoParaConferir(atual, updates));
        for (const variante of variantes) {
          TruthGate.verifyVariantAxiom(variante, {
            costPrice: mesclado.costPrice,
          });
        }
        const { recusa: recusaDeSku, donosLocais: donosLocaisDeSku } =
          await inspecionarSkusDasVariacoes(variantes, id, apagar);
        if (recusaDeSku) throw new RecusaDoCadastroDeProduto(recusaDeSku);

        const gravaPreco =
          updates.price !== undefined ||
          updates.costPrice !== undefined ||
          updates.originalPrice !== undefined;
        if (
          !baseUpdatedAt &&
          (gravaPreco ||
            updates.stock !== undefined ||
            variantes.some((v) => v.stockIncrement !== undefined))
        ) {
          throw new RecusaDoCadastroDeProduto(
            gravaPreco
              ? "Não consegui conferir a versão do preço. Recarregue o produto antes de salvar de novo."
              : "Não consegui conferir a versão do estoque. Recarregue o produto antes de salvar de novo.",
          );
        }
        // Leitura antes de gravar (nada foi escrito ainda): com prazo, para a
        // rede pendurada não segurar o botão aqui.
        const imagensDasApagadas =
          apagar.length > 0
            ? await aguardarComPrazo(
                Promise.resolve(
                  supabase
                    .from("product_variants")
                    .select("id, image_url")
                    .eq("product_id", id)
                    .in("id", apagar),
                ),
                PRAZO_DE_LER_O_PRODUTO_MS,
                () =>
                  erroDeConsultaSemResposta(
                    MENSAGEM_PRODUTO_LEITURA_SEM_RESPOSTA,
                  ),
              )
            : null;
        if (imagensDasApagadas?.error) throw imagensDasApagadas.error;

        const dbUpdates = atualizacoesDoProdutoParaBanco(updates);
        const dbVariants = variacoesParaBanco(variantes);
        const variantesParaRpc = prepararVariantesParaTrocaDeUnicos(
          dbVariants,
          atual?.variants ?? [],
          donosLocaisDeSku,
        );
        // Na RPC, `UPDATE produtos` roda antes de `DELETE`/`UPDATE` em
        // `product_variants`. Se o produto-pai está assumindo o código de barras
        // de uma variação excluída ou alterada neste mesmo salvar, liberamos a
        // variação primeiro e aplicamos `codigo_barras` no pai em seguida (com
        // a nova versão devolvida pela 1ª etapa).
        const codigoNovoDoPai =
          typeof dbUpdates.codigo_barras === "string"
            ? dbUpdates.codigo_barras.trim()
            : "";
        const doadoraDoCodigoDoPai =
          codigoNovoDoPai !== "" &&
          !dbVariants.some((v) => v.codigo_barras === codigoNovoDoPai)
            ? (atual?.variants ?? []).find((v) => {
                const codigoAntigo =
                  typeof v.codigoBarras === "string"
                    ? v.codigoBarras.trim()
                    : "";
                if (codigoAntigo !== codigoNovoDoPai) return false;
                return (
                  apagar.includes(v.id) ||
                  dbVariants.some(
                    (item) =>
                      item.id === v.id &&
                      item.codigo_barras !== codigoNovoDoPai,
                  )
                );
              })
            : undefined;
        const dbUpdatesPrimeiraEtapa = doadoraDoCodigoDoPai
          ? (() => {
              const { codigo_barras: _codigo, ...copia } = dbUpdates;
              return copia;
            })()
          : dbUpdates;

        const chamarRpcGrade = (
          base: string | null,
          produtoPatch: Record<string, unknown>,
          variantesLote: Array<any>,
          apagarLote: string[],
        ) =>
          aguardarComPrazo(
            Promise.resolve(
              (supabase.rpc as any)("salvar_produto_com_grade", {
                p_produto_id: id,
                p_base_atualizado_em: base,
                p_produto: produtoPatch,
                p_variantes: variantesLote,
                p_apagar: apagarLote,
              }),
            ) as Promise<{ data: any; error: any }>,
            PRAZO_DE_GRAVAR_O_PRODUTO_MS,
            () =>
              erroDeConsultaSemResposta(MENSAGEM_PRODUTO_EDICAO_SEM_RESPOSTA),
          );

        // O tipo da RPC chega junto com a migration na integração do backend.
        // Com prazo: a RPC pendurada deixava o botão em "Salvando…" para
        // sempre. Estourou: não se sabe se a transação comitou. Repetir é
        // seguro — a RPC confere a versão-base (PRD01): se a primeira gravou,
        // a segunda recusa e a tela recarrega o produto em vez de repetir as
        // variações novas.
        const { data, error } = await chamarRpcGrade(
          baseUpdatedAt ?? null,
          dbUpdatesPrimeiraEtapa,
          variantesParaRpc,
          apagar,
        );
        if (error?.code === "PRD01") {
          const produtoAtual = await fetchProduct(id).catch(() => null);
          throw Object.assign(
            new RecusaDoCadastroDeProduto(
              gravaPreco && produtoAtual?.updatedAt
                ? "O produto mudou enquanto você editava. Confira os valores antes de salvar de novo."
                : "O produto mudou enquanto você editava. Recarregue a página e confira antes de salvar de novo.",
            ),
            { produtoAtual },
          );
        }
        if (error) throw error;

        let resultado = data as {
          ultima_atualizacao: string;
          apagadas: string[];
          recusadas: string[];
        };
        if (doadoraDoCodigoDoPai) {
          const doadoraRecusada =
            apagar.includes(doadoraDoCodigoDoPai.id) &&
            resultado.recusadas.includes(doadoraDoCodigoDoPai.id);
          if (!doadoraRecusada) {
            const houveVariacaoNova = dbVariants.some((v) => !v.id);
            let respostaCodigo: { data: any; error: any };
            try {
              respostaCodigo = await chamarRpcGrade(
                resultado.ultima_atualizacao ?? null,
                { codigo_barras: dbUpdates.codigo_barras },
                [],
                [],
              );
            } catch (erroEtapaCodigo) {
              if (houveVariacaoNova) gradeGravada = true;
              throw erroEtapaCodigo;
            }
            if (respostaCodigo.error) {
              const produtoAtual = await fetchProduct(id).catch(() => null);
              if (houveVariacaoNova && !produtoAtual) gradeGravada = true;
              if (respostaCodigo.error.code === "PRD01") {
                throw Object.assign(
                  new RecusaDoCadastroDeProduto(
                    gravaPreco && produtoAtual?.updatedAt
                      ? "O produto mudou enquanto você editava. Confira os valores antes de salvar de novo."
                      : "O produto mudou enquanto você editava. Recarregue a página e confira antes de salvar de novo.",
                  ),
                  { produtoAtual },
                );
              }
              if (produtoAtual && typeof respostaCodigo.error === "object") {
                throw Object.assign(respostaCodigo.error, { produtoAtual });
              }
              throw respostaCodigo.error;
            }
            if (respostaCodigo.data?.ultima_atualizacao) {
              resultado = {
                ...resultado,
                ultima_atualizacao: respostaCodigo.data.ultima_atualizacao,
              };
            }
          }
        }
        gradeGravada = true;
        // As cópias de backup das fotos removidas (uma de cada vez) começam
        // já, junto com a releitura abaixo, e entram no prazo do "que sobra":
        // a gravação JÁ deu certo e elas não seguram o botão.
        const copiasDeBackup = (async () => {
          for (const imagem of atual?.images ?? []) {
            if (
              updates.images !== undefined &&
              !updates.images.includes(imagem)
            ) {
              await backupStorageFile(imagem);
            }
          }
          for (const variante of imagensDasApagadas?.data ?? []) {
            if (
              variante.image_url &&
              resultado.apagadas.includes(variante.id)
            ) {
              await backupStorageFile(variante.image_url);
            }
          }
        })().catch((erroDaCopia) => {
          console.warn("[useProducts] Cópia de backup falhou:", erroDaCopia);
        });

        // Reler inclui os ids das novas variações e a versão depois dos gatilhos.
        // Se a leitura falhar, a tela precisa travar a repetição do INSERT.
        const produto = await fetchProduct(id);
        if (!produto)
          throw new Error("Produto não encontrado após salvar a grade.");
        versaoDaLista++;
        if (geracaoAdmin === lerGeracaoDosCachesDeAdmin()) {
          cachedAdminProducts = cachedAdminProducts
            ? cachedAdminProducts.map((p) => (p.id === id ? produto : p))
            : null;
          setLocalProducts((prev) =>
            prev.map((p) => (p.id === id ? produto : p)),
          );
          clearAnalyticsCache();
        }
        await esperarOQueSobraDepoisDeGravar(async () => {
          await copiasDeBackup;
          await refreshContext();
        });
        if (resultado.recusadas.length === 0)
          toast.success("Produto atualizado!");
        return { produto, recusadas: resultado.recusadas };
      } catch (err) {
        console.error("Error saving product and variants:", err);
        if (gradeGravada) {
          // A transação já comitou: não oferecer um segundo INSERT às novas.
          const recusa = Object.assign(
            new RecusaDoCadastroDeProduto(
              "As variações novas já foram gravadas, mas não consegui reler o produto. Recarregue a tela antes de salvar de novo: salvar agora repetiria essas variações.",
            ),
            { gradeGravada: true },
          );
          toast.error(recusa.message);
          throw recusa;
        }
        avisarFalhaDoProduto(err, "atualizar");
        throw err;
      }
    },
    [isAdmin, products, fetchProduct, backupStorageFile, refreshContext],
  );

  // #99 (ADMIN-070): mídia é movida para backup/ DEPOIS do soft-delete já
  // confirmado, best-effort — uma falha aqui não desfaz a exclusão nem
  // devolve erro ao admin, só fica logada. Extraído de dentro de
  // `deleteProduct` para ser reaproveitado por `deleteProducts` (lote), que
  // tinha a mesma ordem antiga (mídia antes do soft-delete) — sem isto os
  // dois caminhos divergiriam de novo assim que o segundo ganhasse um
  // chamador.
  const backupProductMediaAfterDelete = useCallback(
    async (product: ProdutoExcluido) => {
      const { id, deleted_at, imagem_urls, imagem_url } = product;
      if (!deleted_at) return;
      try {
        const { data: variants, error: readError } = await supabase
          .from("product_variants")
          .select("image_url")
          .eq("product_id", id);
        const imagens = imagem_urls?.filter(Boolean) ?? [];
        if (!imagens.length && imagem_url) imagens.push(imagem_url);
        if (imagens.length > 0) {
          const backedUpImages = await Promise.all(
            imagens.map(async (img) => (await backupStorageFile(img)) || img),
          );
          // O UPDATE compara as duas colunas originais e a marca desta
          // exclusão na mesma gravação. Nem o backup atrasado nem uma nova
          // exclusão podem pisar no que outro aparelho salvou ou restaurou.
          const atualizarMidia = supabase
            .from("produtos")
            .update({
              imagem_urls: backedUpImages,
              imagem_url: backedUpImages[0] || null,
            })
            .eq("id", id)
            .eq("deleted_at", deleted_at);
          const mesmaCapa =
            imagem_url === null
              ? atualizarMidia.is("imagem_url", null)
              : atualizarMidia.eq("imagem_url", imagem_url);
          // PostgREST recebe a igualdade de text[] como literal de array.
          const mesmasFotos =
            imagem_urls === null
              ? mesmaCapa.is("imagem_urls", null)
              : mesmaCapa.filter(
                  "imagem_urls",
                  "eq",
                  `{${imagem_urls.map((url) => JSON.stringify(url)).join(",")}}`,
                );
          const { error: mediaError } = await mesmasFotos;
          if (mediaError) {
            console.error(
              "[useProducts] Error updating imagem_urls after backup on delete:",
              mediaError,
              product.id,
            );
          }
        }

        if (readError) throw readError;
        // A exclusão está na tabela do produto. Um filtro sobre essa tabela
        // relacionada não protege o UPDATE da variante no PostgREST, e duas
        // requisições abrem uma janela para a restauração. Só copiamos o
        // arquivo: o original permanece no Storage e o link continua válido.
        // A variação guarda o MESMO endereço da foto da galeria que escolheu:
        // essa já ganhou a cópia acima. Copiar de novo (uma vez por variação)
        // só enchia o backup/ de arquivos repetidos. Cada foto própria de
        // variação ganha a sua cópia uma vez.
        const fotosDasVariacoes = new Set(
          (variants ?? [])
            .map(({ image_url }) => image_url)
            .filter((url): url is string => !!url && !imagens.includes(url)),
        );
        await Promise.all(
          [...fotosDasVariacoes].map((url) => backupStorageFile(url)),
        );
      } catch (mediaErr) {
        console.error(
          "[useProducts] Error moving product media to backup after soft-delete:",
          mediaErr,
          product.id,
        );
      }
    },
    [backupStorageFile],
  );

  const deleteProduct = useCallback(
    async (id: string) => {
      if (!isAdmin) {
        toast.error("Permissão negada");
        return;
      }
      const geracaoAdmin = lerGeracaoDosCachesDeAdmin();
      const originalProducts = [...localProducts];
      const originalCache = cachedAdminProducts
        ? [...cachedAdminProducts]
        : null;
      const originalTotal = cachedAdminProductsTotal;
      const listasNaPartida = listasRecebidasRef.current;

      versaoDaLista++;
      cachedAdminProducts = cachedAdminProducts
        ? cachedAdminProducts.filter((p) => p.id !== id)
        : null;
      const cacheSemOProduto = cachedAdminProducts;
      if (cachedAdminProducts !== null) {
        cachedAdminProductsTotal = Math.max(0, cachedAdminProductsTotal - 1);
      }
      setLocalProducts((prev) => prev.filter((p) => p.id !== id));

      try {
        // #99 (ADMIN-070): soft-delete no banco PRIMEIRO. Antes, a mídia era
        // movida para backup/ no Storage ANTES deste UPDATE — se ele
        // falhasse, o catch abaixo restaurava o produto na listagem, mas as
        // fotos já tinham sido movidas: produto "de volta" com todas as URLs
        // quebradas. Com o soft-delete primeiro, uma falha aqui não move
        // arquivo nenhum.
        //
        // Com prazo: o UPDATE pendurado deixava a tela em "Recarregando…" para
        // sempre, sem dizer se excluiu. Estourou: não se sabe se excluiu (cai
        // no `catch`: o produto volta à lista e a frase manda conferir). Uma
        // nova tentativa só grava se a exclusão anterior não foi aplicada.
        //
        // O retorno confirma a exclusão (RLS pode devolver zero linhas sem
        // erro) e traz as fotos da linha realmente excluída, não as da lista.
        const { data: excluidas, error } = await aguardarComPrazo(
          Promise.resolve(
            supabase
              .from("produtos")
              .update({
                deleted_at: new Date().toISOString(),
                ativo: false,
              })
              .eq("id", id)
              .is("deleted_at", null)
              .select(COLUNAS_DO_PRODUTO_EXCLUIDO),
          ),
          PRAZO_DE_GRAVAR_O_PRODUTO_MS,
          () =>
            erroDeConsultaSemResposta(MENSAGEM_PRODUTO_EXCLUSAO_SEM_RESPOSTA),
        );

        if (error) throw error;
        if (!excluidas?.length) {
          throw new RecusaDoCadastroDeProduto(MSG_PRODUTO_NAO_EXCLUIDO);
        }

        versaoDaLista++;
        if (geracaoAdmin === lerGeracaoDosCachesDeAdmin()) {
          clearAnalyticsCache();
        }
        await refreshContext();
        toast.success("Produto removido");

        // Mídia depois, best-effort: o soft-delete já foi confirmado, então
        // uma falha aqui NÃO desfaz a exclusão nem devolve "Erro ao excluir
        // produto" para o admin — só fica logada (try/catch próprio dentro
        // de `backupProductMediaAfterDelete`, de onde nenhum erro escapa como
        // promessa rejeitada). NÃO se espera: o backup chama Storage e UPDATEs
        // sem prazo, e uma resposta que nunca vem deixava esta função sem
        // devolver — a tela ficava em "atualizando" e, ao excluir o último
        // produto, nunca chegava ao estado vazio.
        void backupProductMediaAfterDelete(excluidas[0]);

        return true;
      } catch (err: any) {
        console.error("Error deleting product:", err);
        // Enquanto a exclusão esperava, uma leitura pode ter trazido outra
        // lista (a lojista trocou de categoria): ela é a verdade da tela e o
        // retrato de antes não a pisa. A cópia sem filtro só é devolvida se
        // ninguém a trocou nesse intervalo e a sessão admin ainda é a mesma.
        const mesmaSessao = geracaoAdmin === lerGeracaoDosCachesDeAdmin();
        const outraListaChegou = listasRecebidasRef.current !== listasNaPartida;
        if (
          mesmaSessao &&
          (!outraListaChegou || cachedAdminProducts === cacheSemOProduto)
        ) {
          cachedAdminProducts = originalCache;
          cachedAdminProductsTotal = originalTotal;
        }
        if (mesmaSessao && !outraListaChegou) {
          setLocalProducts(originalProducts);
        }
        if (ehConsultaSemResposta(err)) {
          toast.error(err.message, {
            duration: DURACAO_DO_AVISO_SEM_RESPOSTA_MS,
          });
        } else if (err instanceof RecusaDoCadastroDeProduto) {
          toast.error(err.message, {
            duration: DURACAO_DO_AVISO_SEM_RESPOSTA_MS,
          });
        } else {
          toast.error("Erro ao excluir produto");
        }
        return false;
      }
    },
    [isAdmin, localProducts, backupProductMediaAfterDelete, refreshContext],
  );

  // Bulk Delete
  const deleteProducts = useCallback(
    async (ids: string[]) => {
      if (!isAdmin) {
        toast.error("Permissão negada");
        return false;
      }
      const geracaoAdmin = lerGeracaoDosCachesDeAdmin();
      const originalProducts = [...localProducts];
      const originalCache = cachedAdminProducts
        ? [...cachedAdminProducts]
        : null;
      const originalTotal = cachedAdminProductsTotal;

      versaoDaLista++;
      cachedAdminProducts = cachedAdminProducts
        ? cachedAdminProducts.filter((p) => !ids.includes(p.id))
        : null;
      if (cachedAdminProducts !== null) {
        cachedAdminProductsTotal = Math.max(
          0,
          cachedAdminProductsTotal - ids.length,
        );
      }
      setLocalProducts((prev) => prev.filter((p) => !ids.includes(p.id)));

      // Os que o banco JÁ excluiu: se o lote falhar no meio, eles não voltam
      // para a lista (tocar neles dava "Produto não encontrado").
      const excluidos: string[] = [];
      try {
        // #99 (ADMIN-070): mesma correção do `deleteProduct` unitário —
        // soft-delete de CADA produto primeiro, mídia depois. Antes, a mídia
        // do produto era movida para backup/ ANTES do UPDATE em `produtos`;
        // se ele falhasse, o catch abaixo restaurava o LOTE inteiro na
        // listagem, mas os arquivos já tinham sido movidos.
        for (const id of ids) {
          const product = originalProducts.find((p) => p.id === id);
          if (!product) continue;

          // A linha devolvida confirma a exclusão e traz as fotos atuais.
          const { data: excluidas, error } = await supabase
            .from("produtos")
            .update({
              deleted_at: new Date().toISOString(),
              ativo: false,
            })
            .eq("id", id)
            .is("deleted_at", null)
            .select(COLUNAS_DO_PRODUTO_EXCLUIDO);

          if (error) throw error;
          if (!excluidas?.length) {
            throw new RecusaDoCadastroDeProduto(MSG_PRODUTO_NAO_EXCLUIDO);
          }
          excluidos.push(id);

          // Mídia best-effort, depois do soft-delete confirmado deste
          // produto — mesma função usada por `deleteProduct`, e também sem
          // esperar: um backup pendurado parava o lote no meio e a lista
          // nunca era atualizada.
          void backupProductMediaAfterDelete(excluidas[0]);
        }

        versaoDaLista++;
        await refreshContext();
        toast.success(
          ids.length === 1
            ? "1 produto removido"
            : `${ids.length} produtos removidos`,
        );
        return true;
      } catch (err) {
        console.error("Error deleting products:", err);
        if (geracaoAdmin === lerGeracaoDosCachesDeAdmin()) {
          const aindaExiste = (p: { id: string }) => !excluidos.includes(p.id);
          cachedAdminProducts = originalCache?.filter(aindaExiste) ?? null;
          cachedAdminProductsTotal = Math.max(
            0,
            originalTotal - excluidos.length,
          );
          setLocalProducts(originalProducts.filter(aindaExiste));
        }
        toast.error(
          err instanceof RecusaDoCadastroDeProduto
            ? err.message
            : "Erro ao excluir produtos",
        );
        return false;
      }
    },
    [isAdmin, localProducts, backupProductMediaAfterDelete, refreshContext],
  );

  // Bulk Status Update
  const updateProductsStatus = useCallback(
    async (ids: string[], isActive: boolean) => {
      if (!isAdmin) {
        toast.error("Permissão negada");
        return false;
      }
      const geracaoAdmin = lerGeracaoDosCachesDeAdmin();
      const originalProducts = [...localProducts];
      const originalCache = cachedAdminProducts
        ? [...cachedAdminProducts]
        : null;

      versaoDaLista++;
      cachedAdminProducts = cachedAdminProducts
        ? cachedAdminProducts.map((p) => {
            if (ids.includes(p.id)) {
              const updated = Object.assign({}, p);
              updated.isActive = isActive;
              return updated;
            }
            return p;
          })
        : null;
      setLocalProducts((prev) =>
        prev.map((p) => {
          if (ids.includes(p.id)) {
            const updated = Object.assign({}, p);
            updated.isActive = isActive;
            return updated;
          }
          return p;
        }),
      );

      try {
        // `.select("id")`: sem o cargo de admin o RLS não dá erro, só não mexe
        // em linha nenhuma (ver `MSG_PRODUTO_NAO_EXCLUIDO`).
        // `deleted_at IS NULL`: com a lista velha, ativar em lote um produto
        // que outro aparelho já excluiu o deixava ativo (o mesmo filtro de
        // `updateProduct`). Só excluídos no lote: zero linhas, cai na recusa.
        const { data: alteradas, error } = await supabase
          .from("produtos")
          .update({ ativo: isActive })
          .in("id", ids)
          .is("deleted_at", null)
          .select("id");

        if (error) throw error;
        if (!alteradas?.length) {
          throw new RecusaDoCadastroDeProduto(MSG_PRODUTOS_NAO_ALTERADOS);
        }

        versaoDaLista++;
        await refreshContext();
        toast.success("Status atualizado");
        return true;
      } catch (err) {
        console.error("Error updating products status:", err);
        if (geracaoAdmin === lerGeracaoDosCachesDeAdmin()) {
          cachedAdminProducts = originalCache;
          setLocalProducts(originalProducts);
        }
        toast.error(
          err instanceof RecusaDoCadastroDeProduto
            ? err.message
            : "Erro ao atualizar status",
        );
        return false;
      }
    },
    [isAdmin, localProducts, refreshContext],
  );

  const statusEmGravacao = useRef(new Set<string>());
  const toggleProductStatus = useCallback(
    async (id: string, currentStatus: boolean) => {
      if (statusEmGravacao.current.has(id)) return false;
      statusEmGravacao.current.add(id);
      const geracaoAdmin = lerGeracaoDosCachesDeAdmin();
      versaoDaLista++;
      cachedAdminProducts = cachedAdminProducts
        ? cachedAdminProducts.map((p) => {
            if (p.id === id) {
              const updated = Object.assign({}, p);
              updated.isActive = !currentStatus;
              return updated;
            }
            return p;
          })
        : null;
      setLocalProducts((prev) =>
        prev.map((p) => {
          if (p.id === id) {
            const updated = Object.assign({}, p);
            updated.isActive = !currentStatus;
            return updated;
          }
          return p;
        }),
      );
      try {
        const result = await updateProduct(id, { isActive: !currentStatus });
        if (!result && geracaoAdmin === lerGeracaoDosCachesDeAdmin()) {
          cachedAdminProducts = cachedAdminProducts
            ? cachedAdminProducts.map((p) => {
                if (p.id === id) {
                  const updated = Object.assign({}, p);
                  updated.isActive = currentStatus;
                  return updated;
                }
                return p;
              })
            : null;
          setLocalProducts((prev) =>
            prev.map((p) => {
              if (p.id === id) {
                const updated = Object.assign({}, p);
                updated.isActive = currentStatus;
                return updated;
              }
              return p;
            }),
          );
        }
        return result;
      } catch (err) {
        if (geracaoAdmin === lerGeracaoDosCachesDeAdmin()) {
          cachedAdminProducts = cachedAdminProducts
            ? cachedAdminProducts.map((p) => {
                if (p.id === id) {
                  const updated = Object.assign({}, p);
                  updated.isActive = currentStatus;
                  return updated;
                }
                return p;
              })
            : null;
          setLocalProducts((prev) =>
            prev.map((p) => {
              if (p.id === id) {
                const updated = Object.assign({}, p);
                updated.isActive = currentStatus;
                return updated;
              }
              return p;
            }),
          );
        }
        throw err;
      } finally {
        statusEmGravacao.current.delete(id);
      }
    },
    [updateProduct],
  );

  const uploadProductImages = useCallback(
    async (files: File[], opcoes?: OpcoesDoEnvioDeFoto) => {
      const desmarcar = marcarOperacaoSensivel("upload-de-imagem-do-produto");
      try {
        const urls: string[] = [];

        for (const file of files) {
          try {
            let entrada = file;
            if (ehHeic(file)) {
              const convertida = await converterHeicParaJpeg(file);
              if (!convertida) {
                throw new Error("A imagem não abre neste aparelho.");
              }
              entrada = convertida;
            }
            // Laudo 0109 (C2): o arquivo cru do celular (foto de 12 MP = vários
            // MB) ia inteiro ao bucket e era servido a quem escapar do pipeline
            // de render. Redimensiona ANTES do upload — e `redimensionarImagem`
            // é fail-open: na falha volta o próprio arquivo, o upload segue.
            const pronto = await arquivoJpegSemExif(
              await redimensionarImagem(entrada),
            );
            const fileExt = extensaoDaFoto(pronto);
            // Com `opcoes.piramide` (só o painel a entrega), as 3 cópias
            // reduzidas sobem antes e a original ganha nome marcado; sem ela,
            // ou em qualquer falha das cópias, `<uuid>.<ext>` como sempre.
            const filePath = await gravarFotoComPiramide({
              bucket: supabase.storage.from("products"),
              base: gerarUuidV4(),
              ext: fileExt,
              foto: pronto,
              piramide: opcoes?.piramide,
            });

            const {
              data: { publicUrl },
            } = supabase.storage.from("products").getPublicUrl(filePath);

            urls.push(publicUrl);
          } catch (err) {
            console.error("Error uploading file:", err);
            toast.error(`Erro ao enviar imagem ${file.name}`);
          }
        }

        return urls;
      } finally {
        desmarcar();
      }
    },
    [],
  );

  // Recommendations Logic - Server Side RPC
  const fetchRecommendations = useCallback(
    async (productId: string, limit = 4) => {
      try {
        const { data, error } = await (supabase.rpc as any)(
          "get_product_recommendations",
          {
            p_product_id: productId,
            p_limit: limit,
          },
        );

        if (error) throw error;

        // `get_product_recommendations` devolve `SETOF produtos`: SEM as
        // variações. Sem elas o card não vê tamanho/cor, não trava, e a peça
        // ia ao carrinho sem escolha (o servidor só recusava no pagamento).
        // Mesma busca de `loadProducts` (uma consulta para os ids da faixa).
        const linhas = (data ?? []) as any[];
        let variantes: any[] | null = [];
        if (linhas.length > 0) {
          try {
            const { data: lidas, error: varError } = await supabase
              .from("product_variants")
              .select("*")
              .in(
                "product_id",
                linhas.map((l: any) => l.id),
              );
            if (varError) {
              console.error(
                "[useProducts] Error fetching recommendation variants:",
                varError,
              );
            }
            // Sem resposta não se sabe se há variação: nunca vira "não tem".
            variantes = varError ? null : (lidas ?? null);
          } catch (varErr) {
            console.error(
              "[useProducts] Recommendation variants request failed:",
              varErr,
            );
            variantes = null;
          }
        }

        // Falhou a leitura -> FALHA FECHADO: o produto sai marcado e o card
        // abre a página do produto em vez de adicionar.
        const mapped = linhas.map((item: any): Product => {
          const produto = mapProductFromDB({
            ...item,
            product_variants: (variantes ?? []).filter(
              (v: any) => v.product_id === item.id,
            ),
          });
          return variantes === null
            ? { ...produto, variantsUnavailable: true }
            : produto;
        });
        return mapped.sort((a, b) => {
          const aAvailable = a.stock > 0 ? 1 : 0;
          const bAvailable = b.stock > 0 ? 1 : 0;
          return bAvailable - aAvailable;
        });
      } catch (err) {
        console.error("Error fetching recommendations:", err);
        // Falha NÃO é "sem recomendações": o plano B antigo filtrava a lista
        // local — sempre vazia na página da cliente — e devolvia [] como se
        // fosse resposta, o que apagava a cópia boa guardada e escondia a
        // seção por causa de uma falha de rede. O erro sobe para quem chamou
        // (`useRecomendacoesDeProduto`), que mantém o que está na tela.
        throw err;
      }
    },
    [],
  );

  // Deprecated: Synchronous version for backward compatibility
  // Prioritize fetchRecommendations
  const getRecommendations = useCallback(
    (productId: string, limit = 4) => {
      const res: Product[] = [];
      for (const p of products) {
        if (p.id !== productId && p.isActive && p.stock > 0) {
          res.push(p);
          if (res.length >= limit) break;
        }
      }
      return res;
    },
    [products],
  );

  const getCartRecommendations = useCallback(
    (cartProductIds: string[], limit = 4) => {
      const res: Product[] = [];
      for (const p of products) {
        if (!cartProductIds.includes(p.id) && p.isActive && p.stock > 0) {
          res.push(p);
          if (res.length >= limit) break;
        }
      }
      return res;
    },
    [products],
  );

  const getFreeShippingEligibleProducts = useCallback(
    (cartProductIds: string[], limit = 10) => {
      // A faixa "falta X para o frete grátis" (ShippingProgress) tem um
      // "Adicionar" próprio que não passa pela tela do produto -- diferente
      // do ProductCard, que já recusa adicionar produto com variação ativa
      // sem escolha. Em vez de sugerir e barrar (três toques a mais para a
      // cliente), a lista nem oferece produto que exigiria escolha: o
      // mesmo critério do ProductCard (`variants?.some(v => v.active)`).
      const res: Product[] = [];
      for (const p of products) {
        const hasActiveVariant = p.variants?.some((v) => v.active) ?? false;
        if (
          !cartProductIds.includes(p.id) &&
          p.isActive &&
          p.stock > 0 &&
          !hasActiveVariant
        ) {
          res.push(p);
          if (res.length >= limit) break;
        }
      }
      return res;
    },
    [products],
  );

  // Track Recommendation Click
  const trackRecommendationClick = useCallback(
    (_productId: string, _source: string) => {
      // Analytics ping could be restored here if needed
    },
    [],
  );

  // Variant Management
  const addVariant = useCallback(
    async (variantData: Omit<ProductVariant, "id">) => {
      if (!isAdmin) {
        toast.error("Permissão negada");
        return;
      }
      try {
        // TruthGate: custo do pai vem do cache local, sem ida extra à rede;
        // sem ele o axioma de margem é omitido, as violações não.
        TruthGate.verifyVariantAxiom(variantData, {
          costPrice: products.find((p) => p.id === variantData.productId)
            ?.costPrice,
        });

        const { data, error } = await supabase
          .from("product_variants")
          .insert({
            product_id: variantData.productId,
            name: variantData.name,
            value: variantData.value,
            sku: variantData.sku || null,
            codigo_barras: variantData.codigoBarras || null,
            stock_increment: variantData.stockIncrement,
            price_override: variantData.priceOverride,
            active: variantData.active,
            image_url: variantData.imageUrl || null,
          } as any)
          .select()
          .single();

        if (error) throw error;

        if (data) {
          const newVariant = {
            id: data.id,
            productId: data.product_id,
            name: data.name,
            value: data.value,
            stockIncrement: data.stock_increment,
            priceOverride: data.price_override,
            active: data.active,
            sku: data.sku,
            codigoBarras: data.codigo_barras || undefined,
            imageUrl: (data as any).image_url,
          } as ProductVariant;

          // Update products
          await refreshContext();

          toast.success("Variação adicionada");
          return newVariant;
        }
      } catch (err) {
        console.error("Error adding variant:", err);
        // useProducts-1608: antes disto o toast era uma frase fixa que
        // engolia a mensagem do TruthGate ("Validação de Variante Falhou:
        // ..."), lançada ANTES de qualquer rede em verifyVariantAxiom acima —
        // a lojista via "erro ao adicionar" sem saber qual regra violou.
        toast.error(mensagemAmigavelErroProduto(err, "atualizar"));
        throw err;
      }
    },
    [isAdmin, products, refreshContext],
  );

  const updateVariant = useCallback(
    async (id: string, updates: Partial<ProductVariant>) => {
      if (!isAdmin) {
        toast.error("Permissão negada");
        return;
      }
      try {
        // TruthGate: valida a variante MESCLADA (atual + patch), não só o
        // patch — senão estoque e override são checados contra os campos
        // ausentes do update. Pai e variante atual saem do cache local.
        const parent = products.find((p) =>
          p.variants?.some((v) => v.id === id),
        );
        TruthGate.verifyVariantAxiom(
          { ...(parent?.variants?.find((v) => v.id === id) ?? {}), ...updates },
          { costPrice: parent?.costPrice },
        );

        let oldImageUrl: string | null = null;
        if (updates.imageUrl !== undefined) {
          const { data: variant } = (await supabase
            .from("product_variants")
            .select("image_url" as any)
            .eq("id", id)
            .single()) as any;
          oldImageUrl = variant?.image_url || null;
        }

        const dbUpdates: any = {};
        if (updates.name !== undefined) dbUpdates.name = updates.name;
        if (updates.value !== undefined) dbUpdates.value = updates.value;
        if (updates.sku !== undefined) dbUpdates.sku = updates.sku || null;
        if (updates.codigoBarras !== undefined)
          dbUpdates.codigo_barras = updates.codigoBarras || null;
        if (updates.stockIncrement !== undefined)
          dbUpdates.stock_increment = updates.stockIncrement;
        // Chave presente grava — e vazio vira NULL de verdade (laudo 0109,
        // A1). Sem o `?? null`, apagar o override da variação era impossível:
        // o campo saía do form, o UPDATE não levava a coluna, o preço antigo
        // sobrevivia. `sku` já tinha o mesmo tratamento aqui.
        if (updates.priceOverride !== undefined)
          dbUpdates.price_override = updates.priceOverride ?? null;
        if (updates.active !== undefined) dbUpdates.active = updates.active;
        if (updates.imageUrl !== undefined)
          dbUpdates.image_url = updates.imageUrl;

        const { data, error } = await supabase
          .from("product_variants")
          .update(dbUpdates)
          .eq("id", id)
          .select()
          .single();

        if (error) throw error;

        if (data) {
          if (
            updates.imageUrl !== undefined &&
            oldImageUrl &&
            oldImageUrl !== updates.imageUrl
          ) {
            await backupStorageFile(oldImageUrl);
          }

          // Update local state
          await refreshContext();
          toast.success("Variação atualizada");
        }
      } catch (err) {
        console.error("Error updating variant:", err);
        // useProducts-1608: mesma troca — deixa passar a frase do TruthGate
        // (verifyVariantAxiom roda acima, antes do UPDATE) em vez de um
        // "erro ao atualizar" fixo que não diz qual regra falhou.
        toast.error(mensagemAmigavelErroProduto(err, "atualizar"));
        throw err;
      }
    },
    [isAdmin, products, refreshContext, backupStorageFile],
  );

  const deleteVariant = useCallback(
    async (id: string) => {
      if (!isAdmin) {
        toast.error("Permissão negada");
        return;
      }
      try {
        const { data: variant } = (await supabase
          .from("product_variants")
          .select("image_url" as any)
          .eq("id", id)
          .single()) as any;

        // `.select("id")`: sem o cargo de admin o RLS não dá erro, só não
        // apaga linha nenhuma (ver `MSG_PRODUTO_NAO_EXCLUIDO`).
        const { data: apagadas, error } = await supabase
          .from("product_variants")
          .delete()
          .eq("id", id)
          .select("id");

        if (error) throw error;
        if (!apagadas?.length) {
          throw new RecusaDoCadastroDeProduto(MSG_VARIACAO_NAO_EXCLUIDA);
        }

        if (variant?.image_url) {
          await backupStorageFile(variant.image_url);
        }

        await refreshContext();
        toast.success("Variação removida");
      } catch (err) {
        console.error("Error deleting variant:", err);
        // useProducts-1608: os cinco catches de variante usam a mesma
        // tradutora — se algum dia uma guarda passar a rodar antes deste
        // delete (hoje não roda nenhuma), a frase do TruthGate já sai certa
        // em vez de ficar escondida atrás de um texto fixo.
        toast.error(mensagemAmigavelErroProduto(err, "atualizar"));
        throw err;
      }
    },
    [isAdmin, refreshContext, backupStorageFile],
  );

  /**
   * Apaga as variações UMA POR VEZ: o banco recusa apagar a que já está num
   * pedido (23503), e num DELETE em lote essa uma seguraria todas as que podiam
   * sair. A tela é recarregada UMA vez e há UM aviso, no fim.
   *
   * Se alguma foi recusada, o erro lançado é o da primeira recusa (com o
   * `code` do Postgres) e leva `recusadas`: os ids que ficaram no banco. Quem
   * chama (o formulário) decide o que fazer com elas.
   */
  const deleteVariants = useCallback(
    async (ids: string[]) => {
      if (!isAdmin) {
        toast.error("Permissão negada");
        return false;
      }
      if (
        semFilaOffline &&
        typeof navigator !== "undefined" &&
        !navigator.onLine
      ) {
        toast.error(
          "Sem conexão: o produto não foi salvo. Suas alterações continuam nesta tela.",
        );
        return false;
      }
      try {
        const { data: variants } = (await supabase
          .from("product_variants")
          .select("id, image_url" as any)
          .in("id", ids)) as any;

        const recusadas: string[] = [];
        const apagadas: string[] = [];
        let primeiraRecusa: unknown = null;
        for (const id of ids) {
          // `.select("id")`: sem o cargo de admin o RLS não dá erro, só não
          // apaga linha nenhuma — essa também é recusa (ver
          // `MSG_PRODUTO_NAO_EXCLUIDO`).
          const { data: linhasApagadas, error } = await supabase
            .from("product_variants")
            .delete()
            .eq("id", id)
            .select("id");
          if (error || !linhasApagadas?.length) {
            if (primeiraRecusa === null) {
              primeiraRecusa =
                error ??
                new RecusaDoCadastroDeProduto(MSG_VARIACAO_NAO_EXCLUIDA);
            }
            recusadas.push(id);
          } else {
            apagadas.push(id);
          }
        }

        if (variants && variants.length > 0) {
          for (const v of variants) {
            if (v.image_url && apagadas.includes(v.id)) {
              await backupStorageFile(v.image_url);
            }
          }
        }

        // As que saíram de verdade precisam sumir da tela, mesmo que outra
        // tenha sido recusada.
        if (apagadas.length > 0) await refreshContext();

        if (recusadas.length > 0) {
          throw Object.assign(primeiraRecusa as object, { recusadas });
        }

        toast.success("Variações removidas");
        return true;
      } catch (err) {
        console.error("Error deleting variants:", err);
        // useProducts-1608: mesma tradutora dos outros quatro pontos.
        toast.error(mensagemAmigavelErroProduto(err, "atualizar"));
        throw err;
      }
    },
    [isAdmin, refreshContext, backupStorageFile, semFilaOffline],
  );

  const upsertVariants = useCallback(
    async (productId: string, variants: Array<any>) => {
      if (!isAdmin) {
        toast.error("Permissão negada");
        return false;
      }
      if (
        semFilaOffline &&
        typeof navigator !== "undefined" &&
        !navigator.onLine
      ) {
        toast.error(
          "Sem conexão: o produto não foi salvo. Suas alterações continuam nesta tela.",
        );
        return false;
      }
      try {
        // TruthGate: valida o lote inteiro antes de qualquer upsert, para não
        // gravar metade das variantes e abortar na outra metade.
        const parentCost = products.find((p) => p.id === productId)?.costPrice;
        for (const variant of variants) {
          TruthGate.verifyVariantAxiom(variant, { costPrice: parentCost });
        }

        // SKU de variação é único na loja inteira: conferir ANTES de gravar
        // qualquer linha, para a lojista ler qual SKU e de quem é, em vez da
        // frase genérica do banco no fim do salvar. As variações deste produto
        // que o lote regrava não contam contra si mesmas.
        const recusaDeSku = await conferirSkusDasVariacoes(variants, productId);
        if (recusaDeSku) throw new RecusaDoCadastroDeProduto(recusaDeSku);

        const dbVariants = variacoesParaBanco(variants, productId);

        // useProducts-1591: um `.upsert()` só com o lote misto (linhas com e
        // sem `id`) quebrava TUDO. O postgrest-js monta `columns` com a UNIÃO
        // das chaves de todas as linhas e só manda `Prefer: missing=default`
        // quando `defaultToNull: false` é passado (não era) — sem isso, a
        // linha nova (sem `id`) ia com `id` NULL contra a PK NOT NULL de
        // `product_variants`, e o lote inteiro abortava com 23502. Separar
        // por operação: INSERT para quem não tem `id` (o banco gera via
        // `uuid_generate_v4()`) e UPSERT com `onConflict: "id"` só para quem
        // já tem — cada linha só carrega as colunas que faz sentido carregar.
        const variantesNovas = dbVariants.filter((item) => !item.id);
        // As existentes ainda se dividem: o postgrest-js monta `columns` com a
        // UNIÃO das chaves do lote (mesma razão da separação acima), então uma
        // linha sem `stock_increment` num lote em que outra tem a mandaria como
        // NULL. Quem leva o estoque e quem não leva vão em requisições próprias.
        const variantesExistentes = dbVariants.filter(
          (item) => item.id && "stock_increment" in item,
        );
        const variantesExistentesSemEstoque = dbVariants.filter(
          (item) => item.id && !("stock_increment" in item),
        );

        // Ordem importa (revisão de useProducts-1591): as duas requisições não
        // são uma transação. A fase IDEMPOTENTE (upsert por id das que já
        // existem) vai primeiro; se ela falhar, nada novo foi gravado e o
        // "Salvar" de novo repete tudo sem efeito colateral. A fase que NÃO é
        // idempotente (INSERT das novas, com id temp- no formulário) fica por
        // último — se falhar, o banco continua como antes dela.
        if (variantesExistentes.length > 0) {
          const { error } = await supabase
            .from("product_variants")
            .upsert(variantesExistentes, { onConflict: "id" });
          if (error) throw error;
        }

        if (variantesExistentesSemEstoque.length > 0) {
          const { error } = await supabase
            .from("product_variants")
            .upsert(variantesExistentesSemEstoque, { onConflict: "id" });
          if (error) throw error;
        }

        if (variantesNovas.length > 0) {
          const { error } = await supabase
            .from("product_variants")
            .insert(variantesNovas);
          if (error) throw error;
        }

        await refreshContext();
        toast.success("Variações salvas");
        return true;
      } catch (err) {
        console.error("Error upserting variants:", err);
        // useProducts-1608: `verifyVariantAxiom` roda em loop, ANTES de
        // qualquer INSERT/UPSERT (linha ~1571) — o "Erro ao salvar as
        // variantes" fixo escondia exatamente a frase que diz qual axioma
        // violou (ex.: estoque acima de 10.000), obrigando a lojista a
        // adivinhar em vez de ler a regra.
        toast.error(mensagemAmigavelErroProduto(err, "atualizar"));
        throw err;
      }
    },
    [isAdmin, products, refreshContext, semFilaOffline],
  );

  return {
    products,
    loading: currentLoading,
    catalogoDaRedeAplicado,
    catalogoErro,
    isLoaded: !currentLoading, // Derived property for backward compatibility
    fetchProducts,
    loadProducts,
    loadProductsSemCusto,
    fetchAdminProducts: loadProducts, // Alias for backward compatibility if needed
    getProductById,
    addProduct,
    updateProduct,
    salvarProdutoComGrade,
    deleteProduct,
    deleteProducts,
    updateProductsStatus,
    fetchRecommendations,
    getRecommendations,
    getCartRecommendations,
    uploadProductImages,
    copiarImagemParaDuplicacao,
    trackRecommendationClick,
    addVariant,
    updateVariant,
    deleteVariant,
    deleteVariants,
    upsertVariants,
    fetchProduct,
    getFreeShippingEligibleProducts,
    toggleProductStatus,
    idDaContaViva,
    podeExportarProdutos: isAdmin,
    nomeDaLoja: nomeDaLoja(config),
  };
}
