import { LazyImage } from "@/components/LazyImage";
import { AdminHelpModal } from "@/components/admin/AdminHelpModal";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import {
  LocalBufferedInput,
  LocalBufferedTextarea,
} from "@/components/admin/LocalBufferedInput";
import { PhoneSimulator } from "@/components/admin/PhoneSimulator";
import { PerguntaDeDescarte } from "@/components/admin/atendimento/PerguntaDeDescarte";
import {
  CHAVE_DO_PAINEL,
  TrilhoDaChave,
} from "@/components/admin/chaveDoPainel";
import { AjudaRecolhivel } from "@/components/admin/primitivos/AjudaRecolhivel";
import {
  conterTabNoDialogo,
  controlesDoDialogo,
} from "@/components/admin/primitivos/conterTabNoDialogo";
import {
  AvisoDePecaSemTamanho,
  type TamanhoDaPeca,
} from "@/components/admin/products/AvisoDePecaSemTamanho";
import { CampoDeCategoria } from "@/components/admin/products/CampoDeCategoria";
import { CodigoDoProduto } from "@/components/admin/products/CodigoDoProduto";
import { DicaExpansivel } from "@/components/admin/products/DicaExpansivel";
import { InterruptorDoProduto } from "@/components/admin/products/InterruptorDoProduto";
import {
  AnelDoProgresso,
  BarraDoProgresso,
} from "@/components/admin/products/ProgressoDoProduto";
import { SecaoDoProduto } from "@/components/admin/products/SecaoDoProduto";
import { useTopoCompacto } from "@/components/admin/products/useTopoCompacto";
import {
  RascunhosBufferizados,
  useRascunhosBufferizados,
} from "@/components/admin/rascunhos-bufferizados";
import { AcaoDaBarra } from "@/components/layouts/AcaoDaBarra";
import { ImagemComFallback } from "@/components/ui/custom/ImagemComFallback";
import "@/components/admin/products/formulario-produto.css";
import {
  type LinhaProntaDaGrade,
  ModalVarianteGrade,
} from "@/components/admin/products/ModalVarianteGrade";
import {
  SeletorDeAtributo,
  tipoDoNome,
} from "@/components/admin/products/SeletorDeAtributo";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { CLASSES_DO_BOTAO_CANCELAR_DO_AVISO } from "@/components/ui/classes-do-aviso";
import { ImageAdjuster } from "@/components/ui/custom/ImageAdjuster";
import { LimiteDePedaco } from "@/components/ui/custom/LimiteDePedaco";
import { Skeleton } from "@/components/ui/skeleton";
import { NOMES_DO_PAINEL } from "@/config/nomes-do-painel";
import { useStore } from "@/contexts/StoreContext";
import { useAlturaDoTeclado } from "@/hooks/useAlturaDoTeclado";
import { useAoMudarCategoria } from "@/hooks/useAoMudarCategoria";
import { useCamadaDeTelaCheia } from "@/hooks/useCamadaDeTelaCheia";
import { useCategories } from "@/hooks/useCategories";
import { useConfirmarAcao } from "@/hooks/useConfirmarAcao";
import { useConteudoAteASaida } from "@/hooks/useConteudoAteASaida";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { useProducts } from "@/hooks/useProducts";
import { useTelaDeComputador } from "@/hooks/useTelaDeComputador";
// Só o TIPO da resposta da RPC do PDV — import "type" some da build, então
// não puxa `useVendaPresencial.ts` (nem o cliente Supabase) para este chunk.
import type { RespostaDoCodigo } from "@/hooks/useVendaPresencial";
import { arquivoDaImagemRecortada } from "@/lib/arquivo-da-imagem-recortada";
import { marcarOperacaoSensivel } from "@/lib/atualizacao/operacao-sensivel";
import {
  REGEX_CODIGO_BARRAS,
  normalizarCodigoBarras,
} from "@/lib/codigo-de-barras";
import { tomarCodigoParaCadastro } from "@/lib/codigo-para-cadastro";
import { CLASSE_PRECO_PROMOCIONAL_FUNDO_ESCURO } from "@/lib/cor-do-preco-promocional";
import { descartarFotosDoProduto } from "@/lib/descartar-fotos-do-produto";
import { dicaDoDescontoPorOpcao } from "@/lib/dica-desconto-por-opcao";
import {
  type ConfigDeFrete,
  produtoTemFreteGratisPrometido,
  promessasDeFrete,
} from "@/lib/estrategias-de-frete";
import { destravarAudioDoLeitor } from "@/lib/feedback-do-leitor";
import { soFotosReais } from "@/lib/foto-do-produto";
import { gerarPiramide } from "@/lib/gerar-piramide";
import {
  categoriaExisteNaLista,
  mesmaCategoria,
} from "@/lib/gestao-de-categorias";
import { imagemAbre } from "@/lib/imagem-abre";
import {
  LIMITE_DA_DESCRICAO_DO_PRODUTO,
  LIMITE_DO_NOME_DO_PRODUTO,
} from "@/lib/limites-do-produto";
import { nomeTemConteudoVisivel } from "@/lib/nome-visivel";
import { percentualComUmaCasa } from "@/lib/percentual";
import { pluralizar } from "@/lib/pluralizar";
import { precoDeVitrine, precosPossiveis } from "@/lib/preco-de-vitrine";
import {
  AVISO_ESTOQUE_NAO_RESTAURADO,
  AVISO_PRODUTO_ALTERADO_DEPOIS,
  aoDescartarRascunhoDoProduto,
  apagarRascunhoDoProdutoPelaChave,
  avisoDeCamposEmConflito,
  avisoDeVariacoesAlteradasEmOutroAparelho,
  chaveDoRascunhoDoProduto,
  comABaseDoCadastro,
  ehRascunhoPendenteDoCadastro,
  estoqueDoRascunhoDifereDoBanco,
  esvaziarEstoqueInvalidoDoRascunho,
  lerRascunhoVigenteDoProduto,
  rascunhoSobreOBancoDeHoje,
  serializarRascunhoDoProduto,
  variacoesDoRascunhoComEstoqueDoBanco,
  variacoesExcluidasNoRascunho,
} from "@/lib/rascunho-do-produto";
import {
  comTipoDaExtensao,
  converterHeicParaJpeg,
  ehHeic,
  prepararFoto,
  recusaDeFoto,
} from "@/lib/recusa-de-foto";
import { ehAnimada } from "@/lib/redimensiona-imagem";
import { rotuloDaVariacao } from "@/lib/rotulo-da-variacao";
import { textoVariacoesNaoExcluidas } from "@/lib/texto-variacoes-nao-excluidas";
import { cn, formatCurrency, reaisComEspacoComum } from "@/lib/utils";
import { gerarUuidV4, lerUuidValido } from "@/lib/uuid-v4";
import type { Product, ProductVariant, View } from "@/types";
import {
  type ComEstoqueHerdado,
  ESTOQUE_HERDADO,
  type PrecoDaGradeEmConflito,
  camposQueMudaram,
  estoqueFoiHerdado,
  fotosAposConflito,
  precosDaGradeEmConflito,
  variacaoMudou,
  variacoesAposConflito,
  variacoesQueMudaram,
} from "@/utils/campos-mexidos-do-produto";
import { PrazoEsgotado, comPrazo } from "@/utils/com-prazo";
import {
  ESTOQUE_MAXIMO_DA_VARIACAO_EM_TEXTO,
  MENSAGEM_ESTOQUE_MAXIMO_DA_VARIACAO,
  erroDoEstoqueDaVariacao,
  estoqueDaVariacaoValido,
} from "@/utils/estoque-da-variacao";
import {
  estoqueDoProdutoFoiMexido,
  estoqueQueAPrimeiraVariacaoHerda,
  formComVariacoes,
  variacoesSoComEstoqueMexido,
} from "@/utils/estoque-das-variacoes";
import { ordenarVariantesDoPainel } from "@/utils/fileiras-de-variacao";
import {
  chaveDaIdentidade,
  recadoDoTetoDeVariacoes,
} from "@/utils/grade-de-combinacoes";
import { lazyRetentavel } from "@/utils/lazyRetentavel";
import {
  camposQueFaltam,
  fraseCurtaDoBloqueio,
  fraseCurtaDoEnvioDeFotos,
  motivoDoBloqueioDoProduto,
  motivoDoEnvioDeFotos,
} from "@/utils/motivo-do-bloqueio-do-produto";
import {
  avisoDoEstoqueDigitadoTrocado,
  comOEstoqueDaVariacao,
  soMudouOEstoqueDaVariacao,
} from "@/utils/peca-somada-no-formulario";
import { precoProprioDaVariacao } from "@/utils/preco-da-variacao";
import { avisarProdutoNovoCadastrado } from "@/utils/produto-recem-cadastrado";
import {
  montarCodigoAutomatico,
  prefixoDoCodigo,
  sufixoLivre,
} from "@/utils/sku-automatico";
import {
  acimaDoTetoDePreco,
  mensagemDePrecoAcimaDoTeto,
} from "@/utils/teto-de-preco";
import {
  type TrocaDeValor,
  fraseDaTrocaGuardada,
  trocasDeValorComoOpcaoNova,
  trocasJaGravadasNoBanco,
} from "@/utils/troca-de-valor-da-variacao";
import { ESTOQUE_MAXIMO_DA_VARIACAO } from "@/utils/truth_gate";
import {
  chaveDoGrupo,
  explicacaoDeOutroTipoDeVariacao,
  gruposDeVariacao,
  temGrupoDemais,
  travaDeUmGrupoSo,
} from "@/utils/um-grupo-de-variacao";
import {
  juntarNomes,
  semPrecoProprio,
  variacoesQueNaoSeguemOPreco,
} from "@/utils/variacoes-que-nao-seguem-o-preco";
import {
  type ParDeAtributo,
  SEPARADOR_DE_ATRIBUTOS,
  alinharPelaOrdemGravada,
  dividirEmAtributos,
  juntarAtributos,
  validarAtributos,
} from "@/utils/variante-composta";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  Camera,
  Check,
  ChevronDown,
  DollarSign,
  Edit2,
  HelpCircle,
  Image as ImageIcon,
  Info,
  Layers,
  Loader2,
  Minus,
  Package,
  Plus,
  Power,
  Scissors,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import React, {
  useState,
  useEffect,
  useLayoutEffect,
  useCallback,
  useMemo,
  useRef,
  Suspense,
} from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";

// C5.2 — formato aceito para o código de barras (decisão do lote pdv-c5,
// §5.6): depois de aparar e remover espaços INTERNOS, só letras, números e
// hífen, de 4 a 64 caracteres. EAN/UPC/GTIN são dígitos, mas Code 128/39 têm
// letras — por isso não restringe a dígitos, e não valida dígito
// verificador (fora do escopo deste lote). A regex mora em
// `@/lib/codigo-de-barras`: o recado do balcão usa a mesma.
const MSG_CODIGO_BARRAS_FORMATO_INVALIDO =
  "Só letras, números e hífen, de 4 a 64 caracteres.";
const MSG_CODIGO_BARRAS_DUPLICADO_NA_TELA =
  "Este código já está em outra variação deste produto.";
const MSG_VARIACOES_CODIGO_BARRAS_DUPLICADO =
  "Duas variações deste produto estão com o mesmo código de barras. Troque ou limpe uma delas antes de salvar.";
const MSG_VARIACOES_SKU_DUPLICADO =
  "Duas variações deste produto estão com o mesmo código interno. Troque ou limpe um deles antes de salvar.";

/** O campo "Preço diferente nesta variação" está com um valor, e esse valor é
 * zero ("0,00", "0.00", "0"). Vazio NÃO conta: vazio é "use o preço do
 * produto". Olha só os algarismos, sem interpretar vírgula ou ponto. */
function precoDaVariacaoEhZero(texto: string): boolean {
  return /\d/.test(texto) && !/[1-9]/.test(texto);
}

// C5.3 — o leitor de câmera (LeitorDeCodigo, componente de C2) só entra no
// chunk desta tela quando o lojista realmente clica em "Ler com a câmera":
// import DINÂMICO via `React.lazy`, do mesmo jeito que `conferirCodigoNoBanco`
// (acima) já faz com o cliente Supabase. Estático puxaria o decodificador de
// código de barras (e a câmera) para todo carregamento do formulário.
const LeitorDeCodigo = lazyRetentavel(() =>
  import("@/components/admin/pdv/LeitorDeCodigo").then((modulo) => ({
    default: modulo.LeitorDeCodigo,
  })),
);

// A tela "Gerenciar categorias" só é baixada quando a lojista a abre (pelo
// mesmo motivo do leitor acima): fora dela o formulário não precisa dela.
const GerenciarCategorias = lazyRetentavel(() =>
  import("@/components/admin/categorias/GerenciarCategorias").then(
    (modulo) => ({ default: modulo.GerenciarCategorias }),
  ),
);

// A folha "Nova categoria" (com a galeria de ícones) só é baixada quando a
// lojista a abre, como a tela acima: o formulário não paga por ela no pacote.
const FolhaDeNovaCategoria = lazyRetentavel(() =>
  import("@/components/admin/products/FolhaDeNovaCategoria").then((modulo) => ({
    default: modulo.FolhaDeNovaCategoria,
  })),
);

// C5.3 — sem câmera (desktop sem webcam, navegador sem suporte) o botão
// some: quem lê o código ali é o leitor FÍSICO USB, que digita direto no
// campo (dispensa o modal). Chamada a cada render de propósito — é barata e
// `navigator.mediaDevices` pode mudar entre uma leitura e outra (permissão
// revogada, por exemplo).
/**
 * Os campos de arquivo das fotos ficam escondidos (`display:none`, que não
 * recebe foco). Os botões "Capa", "Tirar foto", "Galeria" e "Mais fotos" são
 * botões de verdade — entram na ordem do Tab — e abrem a escolha de arquivo
 * por aqui, o mesmo desenho do botão de imagem do banner.
 */
const abrirEscolhaDeFoto = (idDoCampo: string) =>
  document.getElementById(idDoCampo)?.click();

function temCameraDisponivel(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function"
  );
}

/**
 * Prazo de UMA foto, da compressão ao fim do upload. Existe porque o botão
 * Publicar fica desligado enquanto há foto subindo e nenhuma das duas etapas
 * tinha prazo: em rede lenta uma promessa que nunca responde segurava a tela
 * para sempre (cliente pagante, 03/10/2026, selo "SLOW" na barra).
 *
 * Por que 90 s: depois da compressão (JPEG 1200 px, ~150-400 KB) o envio de
 * 400 KB a 100 kbps (o patamar "muito lenta" de celular) leva ~32 s; a
 * decodificação/compressão em celular de entrada soma 10-15 s. 90 s cobre esse
 * pior caso REAL com folga, e ainda é curto o bastante para a lojista não
 * esperar mais de um minuto e meio por foto antes de ver "Tentar de novo".
 */
const PRAZO_POR_FOTO_MS = 90_000;

/**
 * Prazo da conferência de um código de barras no SALVAR. A busca é uma consulta
 * curta; passar disto é rede ruim, e estourar vale como "não consegui conferir"
 * (aviso discreto, não bloqueia) -- o índice único do banco fecha a colisão real.
 */
const PRAZO_DO_CODIGO_NO_SALVAR_MS = 10_000;

/** Um só import do cliente do banco, mesmo com várias conferências ao mesmo tempo. */
let importDoClienteDoBanco:
  | Promise<typeof import("@/lib/supabase")>
  | undefined;
function clienteDoBanco() {
  importDoClienteDoBanco ??= import("@/lib/supabase").catch((erro) => {
    importDoClienteDoBanco = undefined;
    throw erro;
  });
  return importDoClienteDoBanco;
}

/**
 * Depois de "Excluir" ou "Tornar principal" as ações da foto em foco ficam
 * travadas por este tempo. As ações são sempre da foto que está em foco, e
 * depois do 1º toque a foto seguinte passa a ocupar o mesmo lugar da tela: um
 * 2º toque rápido (toque duplo) cairia no mesmo botão, já ligado à foto nova, e
 * apagaria uma segunda foto. 400 ms cobre um toque duplo e ainda é curto para
 * quem quer mesmo excluir a próxima.
 */
const TRAVA_DAS_ACOES_DE_FOTO_MS = 400;

/** Uma foto que não subiu: guarda o arquivo para "Tentar de novo". */
interface FotoComFalha {
  id: string;
  file: File;
  motivo: "demorou demais" | "não foi enviada" | "teve o envio cancelado";
}

// Exportado só para o teste chamar direto (não passa pelo componente inteiro)
// — continua sendo um detalhe interno desta tela, não uma API pública. Nome
// `compressProductImage` (não `compressImage`) de propósito: já existe um
// `compressImage` em `src/utils/avatars.ts` (assinatura incompatível,
// `string` → `Promise<string>`), e o TypeScript pega o auto-import errado
// quando os dois se chamam igual.
/** A foto não pôde ser lida (formato que o aparelho não abre, arquivo ruim). */
class FotoIlegivel extends Error {}
class EnvioCancelado extends Error {}

const MAXIMO_DE_FOTOS_DO_PRODUTO = 10;

/** Formatos que o iPhone antigo abre. A original fora daqui (WebP, AVIF) não
 *  pode subir como veio: é o plano B das miniaturas e não teria onde cair. */
const ABRE_NO_IPHONE_ANTIGO = new Set(["image/jpeg", "image/png"]);

/** Nome com a extensão do conteúdo real: o upload tira a extensão do bucket
 *  do NOME, e "foto.webp" com JPEG dentro mente para o Storage. */
const nomeParaOConteudo = (nome: string, tipo: string): string => {
  const png = tipo === "image/png";
  if ((png ? /\.png$/i : /\.jpe?g$/i).test(nome)) return nome;
  return `${nome.replace(/\.[^./\\]+$/, "")}.${png ? "png" : "jpg"}`;
};

/** Algum pixel não é opaco? Lê o que já foi desenhado no canvas. */
const temTransparencia = (
  ctx: CanvasRenderingContext2D,
  largura: number,
  altura: number,
): boolean => {
  try {
    const { data } = ctx.getImageData(0, 0, largura, altura);
    for (let i = 3; i < data.length; i += 4) {
      if ((data.at(i) ?? 255) < 255) return true;
    }
    return false;
  } catch {
    // Sem como ler os pixels: trata como opaca e sai JPEG — quem chama pinta
    // o fundo branco atrás, então a área transparente não vira preto.
    return false;
  }
};

export const compressProductImage = async (
  file: File,
  maxWidth = 1200,
  maxHeight = 1200,
  quality = 0.85,
): Promise<File> => {
  if (ehHeic(file)) {
    const convertida = await converterHeicParaJpeg(file, {
      ladoMaximo: Math.max(maxWidth, maxHeight),
      qualidade: quality,
    });
    if (!convertida) throw new FotoIlegivel();
    return convertida;
  }
  // O canvas só guarda o primeiro quadro; animação sobe como veio.
  if (
    file.type === "image/gif" ||
    ((!file.type || file.type === "application/octet-stream") &&
      /\.gif$/i.test(file.name)) ||
    ((file.type === "image/webp" || file.type === "image/avif") &&
      (await ehAnimada(file)))
  ) {
    if (!(await imagemAbre(file))) throw new FotoIlegivel();
    return file;
  }
  return new Promise<File>((resolve, reject) => {
    if (!file.type.startsWith("image/")) {
      // O filtro aceita a extensão com MIME vazio/genérico, mas precisa abrir.
      void imagemAbre(file).then((abre) =>
        abre ? resolve(file) : reject(new FotoIlegivel()),
      );
      return;
    }
    // Pequena demais para reduzir, mas NÃO pode passar sem abrir: um arquivo
    // estragado (ou outro formato com extensão .jpg) subiria com "sucesso" e a
    // capa apareceria quebrada. A grande já é conferida logo abaixo, no <img>.
    // WebP e AVIF não pulam o canvas, de nenhum peso: iPhone com iOS 13 ou
    // mais velho não abre WebP (AVIF, até o 15), e a ORIGINAL é o plano B das
    // miniaturas — ela tem de sair JPEG (ou PNG, se tiver transparência).
    const soParaConverter = file.size < 100 * 1024;
    if (
      soParaConverter &&
      file.type !== "image/webp" &&
      file.type !== "image/avif"
    ) {
      void imagemAbre(file).then((abre) =>
        abre ? resolve(file) : reject(new FotoIlegivel()),
      );
      return;
    }

    const img = new Image();
    const objectUrl = URL.createObjectURL(file);

    img.onload = () => {
      let width = img.width;
      let height = img.height;

      if (width > height) {
        if (width > maxWidth) {
          height = Math.round((height * maxWidth) / width);
          width = maxWidth;
        }
      } else {
        if (height > maxHeight) {
          width = Math.round((width * maxHeight) / height);
          height = maxHeight;
        }
      }

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;

      const ctx = canvas.getContext("2d");
      if (!ctx) {
        URL.revokeObjectURL(objectUrl);
        resolve(file);
        return;
      }

      // JPEG não tem canal alfa: sem pintar um fundo antes, a área
      // transparente de um PNG (produto recortado, sem fundo) é composta
      // sobre PRETO por padrão do canvas no `toBlob` abaixo — a foto que
      // vende o produto na vitrine aparece com um retângulo preto atrás.
      // Mesmo conserto de `src/utils/avatars.ts`/`src/utils/covers.ts`:
      // branco, ANTES do `drawImage`, mantendo `image/jpeg` (o upload e o
      // resto do app já esperam esse tipo).
      //
      // Exceção: o WebP/AVIF PEQUENO, que só passa pelo canvas para abrir no
      // iPhone antigo (não para pesar menos). Pequeno, ele subiria como veio
      // se fosse PNG — com a transparência. Então mantém: com algum pixel
      // transparente sai PNG; senão, JPEG — e aí o branco vai ATRÁS do que já
      // foi desenhado (`destination-over`). Sem ele, a foto em que não deu
      // para ler os pixels (canvas "sujo") saía JPEG com o fundo PRETO.
      let formato = "image/jpeg";
      if (soParaConverter) {
        ctx.drawImage(img, 0, 0, width, height);
        if (temTransparencia(ctx, width, height)) {
          formato = "image/png";
        } else {
          ctx.globalCompositeOperation = "destination-over";
          ctx.fillStyle = "#FFFFFF";
          ctx.fillRect(0, 0, width, height);
          ctx.globalCompositeOperation = "source-over";
        }
      } else {
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
      }

      canvas.toBlob(
        (blob) => {
          URL.revokeObjectURL(objectUrl);
          // Fica com o menor, como `canvasParaBlobNoFormato`: convertida que
          // não pesa menos que o original perde para ele. Com uma exceção —
          // original que o iPhone antigo não abre (WebP, AVIF) nunca volta:
          // ali a compatibilidade vence o peso.
          if (
            !blob ||
            (blob.size >= file.size && ABRE_NO_IPHONE_ANTIGO.has(file.type))
          ) {
            resolve(file);
            return;
          }
          const tipo = blob.type || formato;
          resolve(
            new File([blob], nomeParaOConteudo(file.name, tipo), {
              type: tipo,
              lastModified: Date.now(),
            }),
          );
        },
        formato,
        quality,
      );
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new FotoIlegivel());
    };

    img.src = objectUrl;
  });
};

/** Par de atributo enquanto está no formulário, com chave estável de render:
 *  remover um par do meio não pode fazer o React reaproveitar a instância do
 *  vizinho com o rascunho que o `LocalBufferedInput` ainda guarda no debounce. */
type ParNoForm = ParDeAtributo & { chave: string };

let contadorDePares = 0;
const parNovo = (): ParNoForm => {
  contadorDePares += 1;
  return { chave: `par-${contadorDePares}`, name: "", value: "" };
};

/** Pares que vieram de fora (edição de linha gravada) ganham chave de render. */
const comChaveDeRender = (pares: ParDeAtributo[]): ParNoForm[] =>
  pares.map((par) => ({ ...parNovo(), ...par }));

/**
 * O que a janela de variação guarda, sem a chave de render dos pares: serve para
 * saber se a lojista MEXEU na janela desde que ela abriu.
 */
const assinaturaDaVariacao = (dados: {
  pares: ParNoForm[];
  sku: string;
  codigoBarras: string;
  stockIncrement: string;
  priceOverride: string;
  active: boolean;
  imageUrl: string;
}): string =>
  JSON.stringify({
    ...dados,
    pares: dados.pares.map(({ name, value }) => ({ name, value })),
  });

interface AdminProductFormViewProps {
  productId?: string;
  onNavigate: (view: View, id?: string, bypassDirtyCheck?: boolean) => void;
  onSetDirty?: (dirty: boolean) => void;
  onSetPublicacaoEmAndamento?: (pendente: boolean) => void;
  /** Registra o que o Voltar do celular faz (fechar a camada aberta). */
  onSetBackOverride?: (fn: (() => void) | null) => void;
  /**
   * L10 — uid de quem está no formulário: o rascunho (com custo e margem do
   * produto) vive em `ikcous_product_form_draft:<uid>` /
   * `ikcous_product_form_draft_edit_<id>:<uid>`. Sem uid a tela não lê nem
   * grava rascunho — nunca cai numa chave compartilhada entre admins.
   */
  userId?: string;
}

const ESTOQUE_MAXIMO_DO_PRODUTO = 10000;
const AJUDA_DO_ESTOQUE_DISPONIVEL =
  "As peças reservadas para pedidos não entram nesse número. Ao conferir a prateleira, não conte essas peças.";
const ID_DO_AVISO_DA_GRADE_PENDENTE = "rascunho-da-grade-pendente";
const ID_DA_OFERTA_DE_RASCUNHO_ANTIGO = "rascunho-antigo-do-produto";

const containerVariants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: 0.1,
      delayChildren: 0.2,
    },
  },
};

// const itemVariants = {
//   hidden: { opacity: 0, y: 20 },
//   visible: { opacity: 1, y: 0 }
// };

type VariacaoDoFormulario = ProductVariant & ComEstoqueHerdado;

interface ProductFormFields {
  name: string;
  description: string;
  price: string;
  costPrice: string;
  originalPrice: string;
  stock: string;
  /** Texto do campo "Avisar quando o estoque chegar a". Vazio = padrão (5). */
  estoqueMinimo: string;
  category: string;
  images: string[];
  freeShipping: boolean;
  isBestseller: boolean;
  isActive: boolean;
  metaTitle: string;
  metaDescription: string;
  sku: string;
  codigoBarras: string;
  variants: VariacaoDoFormulario[];
  weightKg: string;
  widthCm: string;
  heightCm: string;
  lengthCm: string;
}

type FotoDaGaleria = { id: number; url: string };
type AlvoDaFoto = { id: number; lote: string[] };
type GaleriaLocal = {
  imagens: string[];
  lote: string[];
  itens: FotoDaGaleria[];
  proximoId: number;
};
// A chave Symbol atravessa os spreads do formulário, mas fica fora do JSON.
const GALERIA_LOCAL = Symbol("galeria local");
type FormularioComGaleria = ProductFormFields & {
  [GALERIA_LOCAL]?: GaleriaLocal;
};

function galeriaDoFormulario({
  images,
  [GALERIA_LOCAL]: galeriaLocal,
}: Pick<FormularioComGaleria, "images" | typeof GALERIA_LOCAL>): GaleriaLocal {
  // Uma lista lida do banco ou do rascunho é outro lote. Os IDs são locais
  // ao formulário e não entram no produto nem no rascunho.
  return galeriaLocal?.imagens === images
    ? galeriaLocal
    : {
        imagens: images,
        lote: images,
        itens: images.map((url, id) => ({ id, url })),
        proximoId: images.length,
      };
}

function comGaleria(
  form: FormularioComGaleria,
  galeria: GaleriaLocal,
  itens: FotoDaGaleria[],
  proximoId = galeria.proximoId,
): FormularioComGaleria {
  const images = itens.map((foto) => foto.url);
  return {
    ...form,
    images,
    [GALERIA_LOCAL]: { ...galeria, imagens: images, itens, proximoId },
  };
}

function indiceDaFoto(galeria: GaleriaLocal, alvo: AlvoDaFoto) {
  return galeria.lote === alvo.lote
    ? galeria.itens.findIndex((foto) => foto.id === alvo.id)
    : -1;
}

// "Tirar foto" sobe uma foto por vez e espera ela subir para liberar a próxima.
// Várias de uma vez: a câmera do celular primeiro, depois a escolha em lote.
const dicaDeVariasFotos = (ondeEscolher: string) =>
  `Para várias fotos: tire todas com a câmera do celular e escolha juntas ${ondeEscolher}.`;

const AVISO_COMBINACAO_JA_CRIADA =
  "Outro aparelho já criou essa combinação; mantivemos a dele, confira o estoque.";

// A grade do cadastro ficou sem resposta, mas gravou: as do rascunho eram as
// mesmas que já estão no banco. Não foi "outro aparelho", foi o próprio cadastro.
const AVISO_VARIACOES_JA_SALVAS =
  "As variações que já estavam salvas na loja ficaram como estão lá, sem repetir. Confira o estoque.";
const DESCRICAO_VARIACOES_JA_SALVAS =
  "As variações deste produto já estão salvas na loja.";

/** A linha já gravada vence a nova local: seus estoques nunca se somam. */
function juntarVariacoesDeOutroAparelho(
  locais: ProductVariant[],
  criadasNoBanco: ProductVariant[],
) {
  const identidadesDoBanco = new Set(criadasNoBanco.map(chaveDaIdentidade));
  const manter = locais.filter(
    (v) =>
      !v.id.startsWith("temp-") ||
      !identidadesDoBanco.has(chaveDaIdentidade(v)),
  );
  return {
    variants: [...manter, ...criadasNoBanco],
    repetidas: manter.length < locais.length,
  };
}

/**
 * Os campos do formulário a partir do produto como o banco o devolveu. É o que
 * a abertura da edição usa — e o que o salvar usa para RELER o banco quando um
 * salvar termina pela metade (ver `naoApagadas` em `handleSubmit`).
 */
function camposDoFormularioDoProduto(product: Product): ProductFormFields {
  return {
    name: product.name,
    description: product.description,
    price: product.price.toString(),
    costPrice: product.costPrice?.toString() || "",
    originalPrice: product.originalPrice?.toString() || "",
    stock: product.stock.toString(),
    // Zero é escolha da lojista: só `null`/ausente vira campo vazio.
    estoqueMinimo:
      product.estoqueMinimo == null ? "" : String(product.estoqueMinimo),
    category: product.category,
    // Só fotos de verdade: o "Sem Imagem" que a exibição inventa para produto
    // sem foto não entra no formulário (nem, por ele, no banco).
    images: soFotosReais(product.images),
    freeShipping: product.freeShipping,
    isBestseller: product.isBestseller,
    isActive: product.isActive,
    metaTitle: product.metaTitle || "",
    metaDescription: product.metaDescription || "",
    sku: product.sku || "",
    codigoBarras: product.codigoBarras || "",
    // Na ordem da loja (P-M-G...): o banco devolve sem ORDER BY e a linha
    // vendida ou editada pulava para o fim. Linha nova da tela entra no fim.
    variants: ordenarVariantesDoPainel(product.variants || []),
    weightKg: product.weightKg?.toString() || "",
    widthCm: product.widthCm?.toString() || "",
    heightCm: product.heightCm?.toString() || "",
    lengthCm: product.lengthCm?.toString() || "",
  };
}

// 2147483647 é o maior número que a coluna (inteiro de 32 bits) guarda. O
// teto continua valendo, mas a tela não mostra esse número (onda J): são
// duas mensagens, uma para o que não é inteiro e outra para o grande demais.
const ESTOQUE_MINIMO_MAXIMO = 2147483647;
const MENSAGEM_ESTOQUE_ACIMA_DO_TETO =
  "O estoque total não pode passar de 10.000 unidades. Reduza o estoque do produto ou das variações.";
const MENSAGEM_ESTOQUE_MINIMO_INVALIDO =
  "Use um número inteiro: 0, 1, 2… (sem vírgula nem sinal de menos).";
const MENSAGEM_ESTOQUE_MINIMO_GRANDE_DEMAIS =
  "Número grande demais. Use um valor menor.";

/**
 * Lê o campo "Avisar quando o estoque chegar a". Vazio vira `null` (volta ao
 * padrão do projeto, 5); só dígitos viram o número, zero incluído (zero é
 * escolha da lojista). Qualquer outra coisa — negativo, decimal, texto ou
 * acima do que a coluna guarda — vira erro do campo, nunca NaN nem estouro
 * indo para o banco.
 */
function lerEstoqueMinimo(texto: string): {
  valor: number | null;
  erro: string;
} {
  const limpo = texto.trim();
  if (limpo === "") return { valor: null, erro: "" };
  if (!/^\d+$/.test(limpo)) {
    return { valor: null, erro: MENSAGEM_ESTOQUE_MINIMO_INVALIDO };
  }
  const numero = Math.max(0, Math.trunc(Number(limpo)));
  if (!Number.isSafeInteger(numero) || numero > ESTOQUE_MINIMO_MAXIMO) {
    return { valor: null, erro: MENSAGEM_ESTOQUE_MINIMO_GRANDE_DEMAIS };
  }
  return { valor: numero, erro: "" };
}

const limparNumeroDoCampo = (val: string) => {
  if (!val) return "";
  let clean = val.replace(",", ".").replace(/[^\d.-]/g, "");
  const parts = clean.split(".");
  if (parts.length > 2) {
    clean = `${parts[0]}.${parts.slice(1).join("")}`;
  }
  return clean;
};

/** Texto de número do formulário -> número, ou `undefined` se vazio/ilegível. */
const numeroOpcionalDoCampo = (val: string): number | undefined => {
  const limpo = limparNumeroDoCampo(val);
  if (!limpo) return undefined;
  const numero = Number.parseFloat(limpo);
  return Number.isNaN(numero) ? undefined : numero;
};

/**
 * Peso e medidas: abaixo de zero não passa em silêncio (o `Math.max(0, ...)` do
 * payload é só a rede). Lê pelo MESMO caminho que o payload, então o que seria
 * trocado por 0 sem aviso é exatamente o que o campo acusa. Zero e vazio valem.
 */
const erroDaMedida = (texto: string): string => {
  // "1e3" (o campo numérico aceita): `limparNumeroDoCampo` arranca o "e" e leria
  // 13. Recusa, como o estoque.
  if (/e/i.test(texto))
    return "Número inválido. Use só dígitos, vírgula ou ponto.";
  const numero = numeroOpcionalDoCampo(texto);
  return numero !== undefined && numero < 0 ? "Não pode ser negativo." : "";
};

/**
 * O que o formulário grava no produto (sem a lista de variações), a partir dos
 * textos dos campos. É a MESMA função para o formulário de agora e para o que a
 * tela leu ao abrir: a edição compara os dois resultados e manda só o que
 * mudou (ver `campos-mexidos-do-produto.ts`), então a normalização de número,
 * código e foto não pode divergir entre os dois lados.
 *
 * CAMPO VAZIO VAI COMO `null`, NUNCA COMO `undefined` (ADMIN-050, #96).
 * `undefined` significaria "não mexi": a guarda `updates.X !== undefined` do
 * useProducts descarta a chave, o UPDATE sai sem a coluna, o valor antigo
 * sobrevive — e a tela confirma "Salvo". Era assim que desmarcar "Produto em
 * Promoção" mantinha o preço riscado na loja. `null` atravessa a guarda e apaga
 * de verdade. A comparação da edição preserva isso: vazio que mudou vai `null`.
 */
function dadosDoProdutoDoFormulario(
  form: ProductFormFields,
  opcoes: { promocaoLigada: boolean; entregaLocal: boolean },
) {
  const pPrice = numeroOpcionalDoCampo(form.price) || 0;
  const pCost = numeroOpcionalDoCampo(form.costPrice);
  const pOriginal = numeroOpcionalDoCampo(form.originalPrice);
  const pStock = Number(form.stock) || 0;
  const pWeight = numeroOpcionalDoCampo(form.weightKg);
  const pWidth = numeroOpcionalDoCampo(form.widthCm);
  const pHeight = numeroOpcionalDoCampo(form.heightCm);
  const pLength = numeroOpcionalDoCampo(form.lengthCm);

  const sanitizedSku = form.sku
    ? form.sku.trim().toUpperCase().replace(/\s+/g, "-")
    : undefined;
  const sanitizedCodigoBarras = form.codigoBarras
    ? normalizarCodigoBarras(form.codigoBarras)
    : undefined;

  // As dimensões são a ÚNICA exceção à regra do cabeçalho, e de propósito: com
  // entrega local a tela nem mostra esses campos, então `undefined` ali é
  // literalmente "não mexi" — é o que impede que ligar entrega local apague
  // peso e medidas que a lojista já tinha cadastrado para o Melhor Envio. Com
  // entrega nacional a tela mostra os campos, e aí vazio quer dizer limpar.
  const medida = (valor: number | undefined) =>
    opcoes.entregaLocal
      ? undefined
      : valor !== undefined
        ? Math.max(0, valor)
        : null;

  const dados = {
    name: form.name.trim(),
    description: form.description.trim(),
    price: Math.max(0, pPrice),
    costPrice: pCost !== undefined ? Math.max(0, pCost) : null,
    originalPrice:
      opcoes.promocaoLigada && pOriginal !== undefined
        ? Math.max(0, pOriginal)
        : null,
    // `stock` e `sold` NÃO estão aqui: o número que a tela leu ao abrir fica
    // velho quando uma venda o desconta no banco, e mandá-lo de volta
    // devolvia a peça vendida à prateleira. Na edição o estoque só vai se a
    // lojista mexeu (ver `estoqueDoProdutoFoiMexido`) e o vendido nunca vai;
    // no produto novo os dois vão no `addProduct`.
    // Vazio = `null` (volta ao padrão, 5); número inteiro >= 0 vai como está.
    // Texto inválido já bloqueou o salvar, então aqui nunca é NaN.
    estoqueMinimo: lerEstoqueMinimo(form.estoqueMinimo).valor,
    category: form.category,
    // Nunca o marcador "Sem Imagem" (placehold.co): a vitrine mostra
    // `images[0]`, e foto de verdade não pode ficar atrás dele. Sem foto, a
    // lista vai vazia e a exibição põe o marcador por conta própria.
    images: soFotosReais(form.images),
    freeShipping: form.freeShipping,
    isBestseller: form.isBestseller,
    isActive: form.isActive,
    metaTitle: form.metaTitle.trim(),
    metaDescription: form.metaDescription.trim(),
    sku: sanitizedSku || null,
    codigoBarras: sanitizedCodigoBarras || null,
    weightKg: medida(pWeight),
    widthCm: medida(pWidth),
    heightCm: medida(pHeight),
    lengthCm: medida(pLength),
  };
  return { dados, estoque: pStock };
}

// Dinheiro compara pelo valor: tocar no campo e sair devolve "100.00" onde o
// produto abriu como "100" — o mesmo preço, que não é alteração.
const mesmoDinheiro = (a: string, b: string) =>
  a === b || (a !== "" && b !== "" && Number(a) === Number(b));

function isProductFormDirty(
  a: ProductFormFields,
  b: ProductFormFields,
): boolean {
  if (a.name !== b.name) return true;
  if (a.description !== b.description) return true;
  if (!mesmoDinheiro(a.price, b.price)) return true;
  if (!mesmoDinheiro(a.costPrice, b.costPrice)) return true;
  if (!mesmoDinheiro(a.originalPrice, b.originalPrice)) return true;
  if (a.stock !== b.stock) return true;
  if (a.estoqueMinimo !== b.estoqueMinimo) return true;
  if (a.category !== b.category) return true;
  if (a.freeShipping !== b.freeShipping) return true;
  if (a.isBestseller !== b.isBestseller) return true;
  if (a.isActive !== b.isActive) return true;
  if (a.metaTitle !== b.metaTitle) return true;
  if (a.metaDescription !== b.metaDescription) return true;
  if (a.sku !== b.sku) return true;
  if (a.codigoBarras !== b.codigoBarras) return true;
  if (a.weightKg !== b.weightKg) return true;
  if (a.widthCm !== b.widthCm) return true;
  if (a.heightCm !== b.heightCm) return true;
  if (a.lengthCm !== b.lengthCm) return true;

  if (a.images.length !== b.images.length) return true;
  for (let i = 0; i < a.images.length; i++) {
    if (a.images[i] !== b.images[i]) return true;
  }

  if (a.variants.length !== b.variants.length) return true;
  for (let i = 0; i < a.variants.length; i++) {
    const vA = a.variants[i];
    const vB = b.variants[i];
    if (
      vA.id !== vB.id ||
      vA.productId !== vB.productId ||
      vA.sku !== vB.sku ||
      vA.codigoBarras !== vB.codigoBarras ||
      vA.name !== vB.name ||
      vA.value !== vB.value ||
      !Object.is(vA.stockIncrement, vB.stockIncrement) ||
      vA.stock !== vB.stock ||
      vA.priceOverride !== vB.priceOverride ||
      vA.active !== vB.active ||
      vA.imageUrl !== vB.imageUrl
    )
      return true;
  }

  return false;
}

const FormularioDoProduto = React.memo(function FormularioDoProduto({
  productId,
  onNavigate,
  onSetDirty,
  onSetPublicacaoEmAndamento,
  onSetBackOverride,
  userId,
}: AdminProductFormViewProps) {
  const {
    addProduct,
    updateProduct,
    salvarProdutoComGrade,
    upsertVariants,
    deleteVariants,
    uploadProductImages,
    fetchProduct,
    // `= []`: consumidor que não expõe a lista (testes de contrato da tela)
    // deixa a checagem de SKU global degenerar para o produto atual.
    products = [],
    // Quem está na conta AGORA, para quem espera algo no meio do salvar (ver
    // `handleSubmit`): o `isAdmin` e o `user` que o handler enxerga ficam
    // presos à renderização em que ele nasceu, e outra aba pode ter trocado de
    // conta nesse meio-tempo. `= () => undefined`: consumidor que não expõe a
    // leitura (testes de contrato da tela) fica sem a trava, como antes.
    idDaContaViva = () => undefined,
  } = useProducts({ autoFetch: false, semFilaOffline: true });

  // O SKU da variação é UNIQUE na loja INTEIRA, não por produto. A grade gera
  // códigos previsíveis (base reaproveitada, sufixo por valor), então a
  // checagem do modal precisa enxergar a loja, não só este produto. Melhor
  // esforço: se a lista de produtos ainda não carregou, a checagem degenera
  // para o produto atual — e o salvar confere de novo (`upsertVariants`).
  const skusDaLoja = useMemo(
    () =>
      products.flatMap((p: { variants?: ProductVariant[] }) =>
        (p.variants ?? []).map((v) => v.sku ?? ""),
      ),
    [products],
  );
  const {
    categories: dbCategories,
    addCategory,
    updateCategory,
    isLoading: carregandoCategorias,
  } = useCategories();
  const isOffline = useOnlineStatus();
  const { config } = useStore();
  const isLocalShipping = config?.shippingCoverage === "local";
  const {
    marca: marcaDoTopo,
    topo: topoRef,
    compacto: topoCompacto,
  } = useTopoCompacto();

  const [isLoading, setIsLoading] = useState(!!productId);
  const [formData, setFormData] = useState<FormularioComGaleria>({
    name: "",
    description: "",
    price: "",
    costPrice: "",
    originalPrice: "",
    stock: "",
    estoqueMinimo: "",
    category: "",
    images: [] as string[],
    freeShipping: false,
    isBestseller: false,
    isActive: true,
    metaTitle: "",
    metaDescription: "",
    sku: "",
    codigoBarras: "",
    variants: [] as ProductVariant[],
    weightKg: "",
    widthCm: "",
    heightCm: "",
    lengthCm: "",
  });

  const [initialData, setInitialData] = useState({
    name: "",
    description: "",
    price: "",
    costPrice: "",
    originalPrice: "",
    stock: "",
    estoqueMinimo: "",
    category: "",
    images: [] as string[],
    freeShipping: false,
    isBestseller: false,
    isActive: true,
    metaTitle: "",
    metaDescription: "",
    sku: "",
    codigoBarras: "",
    variants: [] as ProductVariant[],
    weightKg: "",
    widthCm: "",
    heightCm: "",
    lengthCm: "",
  });

  const [isSubmitting, setIsSubmitting] = useState(false);
  const salvandoProdutoRef = useRef(false);
  const [showSuccess, setShowSuccess] = useState(false);
  // Um salvar terminou pela metade COM variação nova já gravada e a releitura
  // do banco falhou: o formulário ainda guarda o id provisório (`temp-…`) dela,
  // e salvar de novo a inseriria outra vez. Só recarregar a tela resolve.
  const [precisaRecarregar, setPrecisaRecarregar] = useState(false);
  const [draftChecked, setDraftChecked] = useState(false);
  const [falhouAoGuardarRascunho, setFalhouAoGuardarRascunho] = useState(false);
  const {
    registro: informarRascunhoDoForm,
    temRascunhoPendente: temRascunhoDoForm,
    descarregarRascunhos: descarregarRascunhosDoForm,
    limparRascunhos: limparRascunhosDoForm,
  } = useRascunhosBufferizados();
  const [acaoDoFormAposDescarga, setAcaoDoFormAposDescarga] = useState<
    null | "validando" | "enviar"
  >(null);
  const aguardandoDescargaDoFormRef = useRef(false);
  const [showVariantForm, setShowVariantForm] = useState(false);
  const [perguntandoDescarteDaVariacao, setPerguntandoDescarteDaVariacao] =
    useState(false);
  const solicitarFechamentoDaVariacao = useRef<() => boolean>(() => false);
  const {
    registro: informarRascunhoDaVariacao,
    temRascunhoPendente: temRascunhoDaVariacao,
    descarregarRascunhos: descarregarRascunhosDaVariacao,
    limparRascunhos: limparRascunhosDaVariacao,
  } = useRascunhosBufferizados();
  const [acaoDaVariacaoAposDescarga, setAcaoDaVariacaoAposDescarga] = useState<
    null | "validando" | "salvar"
  >(null);
  const aguardandoDescargaDaVariacaoRef = useRef(false);
  const salvandoVariacaoRef = useRef(false);
  // Grade de combinações: o modal de lote ao lado do unitário.
  const [showGradeForm, setShowGradeForm] = useState(false);
  const solicitarFechamentoDaGrade = useRef<(() => boolean) | null>(null);
  // O Preço de Venda que a grade preencheu (campo estava vazio): a frase "veio
  // da grade" fica sob o campo até a lojista mudar o valor. Não vai para o
  // rascunho — é só um recado da tela, o preço em si fica no `formData`.
  const [precoVeioDaGrade, setPrecoVeioDaGrade] = useState(false);
  const [precoDeVendaDigitado, setPrecoDeVendaDigitado] = useState(false);
  // O Preço de Venda (em centavos) para o qual o botão "Mudar esses N" do
  // aviso sob o campo já fez as variações presas seguirem o produto: o botão
  // vira "Pronto, salve para valer" enquanto o preço digitado for esse.
  const [presasSeguemDesde, setPresasSeguemDesde] = useState<number | null>(
    null,
  );
  const [editingVariant, setEditingVariant] = useState<ProductVariant | null>(
    null,
  );
  // Uma variante é UMA OU MAIS duplas atributo+valor ("Cor"+"Branca" ou
  // "Cor"+"Branca" com "Tamanho"+"PP") que viram UMA linha de variante com
  // estoque próprio — ver `variante-composta.ts`. O modal nasce com um par;
  // "+ Outra coisa que muda" empilha os demais.
  const [variantFormData, setVariantFormData] = useState<
    ComEstoqueHerdado & {
      pares: ParNoForm[];
      sku: string;
      codigoBarras: string;
      stockIncrement: string;
      priceOverride: string;
      active: boolean;
      imageUrl: string;
    }
  >({
    pares: [parNovo()],
    sku: "",
    codigoBarras: "",
    stockIncrement: "0",
    priceOverride: "",
    active: true,
    imageUrl: "",
  });
  const [currentProduct, setCurrentProduct] = useState<any>(null);
  // A recarga após conflito atualiza estoque, fotos e grade, mas não o
  // preço exibido. Não adote aquela versão como base para gravar preço.
  const versaoDosPrecosRef = useRef<string | undefined>(undefined);
  const [conflitoDePrecosComGrade, setConflitoDePrecosComGrade] = useState<
    | (Pick<ProductFormFields, "price" | "costPrice" | "originalPrice"> & {
        // Sem versão (o banco não a devolveu), confirmar não adota versão
        // nova para o preço: o salvar seguinte volta a ser recusado.
        updatedAt?: string;
        // Preço próprio de variação mudado aqui E em outro aparelho.
        grade: PrecoDaGradeEmConflito[];
        // Com grade: desabilita o botão de salvar até confirmar. Sem grade:
        // o botão continua clicável (e handleSubmit bloqueia com aviso) para
        // manter o contrato de recusa explícita no 2º toque sem confirmação.
        travarBotao: boolean;
      })
    | null
  >(null);
  const [showCategoryForm, setShowCategoryForm] = useState(false);
  const solicitarFechamentoDaCategoria = useRef<(() => boolean) | null>(null);
  // A folha "Nova categoria" segue montada até a animação de saída terminar
  // (fechar não pode fazê-la sumir seca); `showCategoryForm` é o estado real.
  const { chave: folhaDeCategoriaMontada, abertura: aberturaDaCategoria } =
    useConteudoAteASaida(showCategoryForm ? "aberta" : null);
  const [gerenciandoCategorias, setGerenciandoCategorias] = useState(false);
  const solicitarFechamentoDoGerenciadorDeCategorias = useRef<
    (() => boolean) | null
  >(null);
  // A folha "Categoria" (o campo a controla; o formulário só precisa saber se
  // está aberta, para o Voltar do celular fechá-la).
  const [escolhendoCategoria, setEscolhendoCategoria] = useState(false);
  // A lojista renomeou ou apagou a categoria que está escolhida AQUI: o campo
  // acompanha. O banco já trocou o nome no produto salvo; sem isto, salvar com o
  // nome velho no campo devolveria o produto à categoria que não existe mais.
  useAoMudarCategoria((mudanca) => {
    if (mudanca.tipo === "renomeada") {
      setFormData((prev) =>
        mesmaCategoria(prev.category ?? "", mudanca.de)
          ? { ...prev, category: mudanca.para }
          : prev,
      );
    } else if (mudanca.tipo === "apagada") {
      setFormData((prev) =>
        mesmaCategoria(prev.category ?? "", mudanca.nome)
          ? { ...prev, category: "" }
          : prev,
      );
    }
  });
  // A categoria que um RASCUNHO restaurado trouxe, ainda por conferir. O rascunho
  // fica guardado no aparelho por até 7 dias; nesse tempo a lojista pode ter
  // renomeado ou apagado a categoria (em "Gerenciar categorias" ou em outro
  // aparelho), e salvar com o nome velho deixaria o produto órfão da vitrine.
  // Depois que a lista de categorias chega, o nome que não existe mais sai do
  // campo e a lojista é avisada de que precisa escolher de novo.
  const [categoriaDoRascunho, setCategoriaDoRascunho] = useState<string | null>(
    null,
  );
  const [categoriaDoRascunhoSumiu, setCategoriaDoRascunhoSumiu] = useState<
    string | null
  >(null);
  useEffect(() => {
    if (categoriaDoRascunho === null) return;
    // Lista ainda chegando (ou vazia por falha de leitura): não dá para afirmar nada.
    if (carregandoCategorias || dbCategories.length === 0) return;
    setCategoriaDoRascunho(null);
    if (categoriaExisteNaLista(categoriaDoRascunho, dbCategories)) return;
    setCategoriaDoRascunhoSumiu(categoriaDoRascunho);
    setFormData((prev) =>
      mesmaCategoria(prev.category ?? "", categoriaDoRascunho)
        ? { ...prev, category: "" }
        : prev,
    );
    toast.warning(
      `A categoria “${categoriaDoRascunho}” do rascunho não existe mais. Escolha a categoria de novo.`,
    );
  }, [categoriaDoRascunho, carregandoCategorias, dbCategories]);
  const [deletedVariantIds, setDeletedVariantIds] = useState<string[]>([]);
  const [variantToDelete, setVariantToDelete] = useState<string | null>(null);
  const variacaoEmExclusao = formData.variants.find(
    (v) => v.id === variantToDelete,
  );
  // Excluir toda a grade preserva o estoque do produto, não o da variação.
  const estoqueSemVariacoes =
    variacaoEmExclusao && formData.variants.length === 1 && formData.isActive
      ? Number(formData.stock)
      : 0;
  // Trocar o nome de uma variação já gravada espera a confirmação da lojista.
  // O banco tenta guardar o nome e o valor anteriores nos itens ainda sem rótulo
  // histórico. A lista do painel e o rastreio recebem esses campos; não há backfill.
  // `aplicar` é o fim do "Salvar variação", adiado até a confirmação.
  const [renomearPendente, setRenomearPendente] = useState<{
    aplicar: () => void;
    nomeDoTipo: string;
    todasAsOpcoes: boolean;
    emPedidos: boolean;
  } | null>(null);
  const [isPromoActive, setIsPromoActive] = useState(false);
  // `key` da seção "Variações": muda UMA vez quando um RASCUNHO com variações
  // é aplicado depois da montagem (o `abertaInicial` da seção só vale na
  // montagem, e o rascunho chega por efeito/toast, já com o corpo montado).
  // Sai no mesmo lote do `setFormData` do rascunho; edições normais não mexem.
  const [chaveDasVariacoes, setChaveDasVariacoes] = useState(0);

  const [skuError, setSkuError] = useState("");
  // Código interno AUTOMÁTICO (ver `utils/sku-automatico.ts`). O valor mora em
  // `formData.sku`, como sempre — estas três peças só decidem QUEM o escreve:
  // `skuAutomatico` liga o gerador; `skuManualGuardado` é o que a lojista tinha
  // (digitado ou já salvo) para voltar se ela desligar; `sufixoAuto` é o final
  // aleatório do código (o começo acompanha a categoria).
  const [skuAutomatico, setSkuAutomatico] = useState(false);
  const [sufixoAuto, setSufixoAuto] = useState("");
  const skuManualGuardado = useRef("");
  // C5.2 — três estados para o código de barras do PRODUTO: `ErroLocal`
  // (formato + duplicidade DENTRO da tela, sem rede) e `ErroRede`
  // (duplicidade no CATÁLOGO inteiro, achada pela RPC no blur) ficam
  // separados de propósito — se fossem um só, editar qualquer variação
  // (que recalcula o `ErroLocal`) apagaria sozinho o aviso de rede que o
  // blur tinha acabado de encontrar. `AvisoRede` é a falha de conexão, que
  // NUNCA bloqueia o salvar (só avisa). Ver `codigoBarrasError` mais abaixo,
  // que combina os dois primeiros para o render e o `isValid`.
  const [codigoBarrasErroLocal, setCodigoBarrasErroLocal] = useState("");
  const [codigoBarrasErroRede, setCodigoBarrasErroRede] = useState("");
  const donoDoErroDeRedeDoProdutoRef = useRef<{
    variantId: string;
    codigo: string;
  } | null>(null);
  const [codigoBarrasAvisoRede, setCodigoBarrasAvisoRede] = useState("");
  // Código de barras da VARIANTE em edição no modal: só formato local +
  // duplicidade no catálogo (a duplicidade DENTRO da tela é uma conta do
  // produto inteiro, recalculada quando a variante entra em
  // `formData.variants` — ver o efeito do produto acima).
  const [variantCodigoBarrasError, setVariantCodigoBarrasError] = useState("");
  const [variantCodigoBarrasAvisoRede, setVariantCodigoBarrasAvisoRede] =
    useState("");
  // C5.3 — qual campo o leitor de câmera está preenchendo agora (`null` =
  // fechado). Só um de cada vez: o modal de variação já cobre o campo do
  // produto, então não há como os dois estarem abertos ao mesmo tempo.
  const [leitorAberto, setLeitorAberto] = useState<
    "produto" | "variacao" | null
  >(null);
  const fecharLeitor = () => setLeitorAberto(null);
  const camadaDoLeitorRef = useCamadaDeTelaCheia<HTMLDivElement>(
    fecharLeitor,
    true,
    leitorAberto !== null,
  );
  function abrirLeitor(alvo: "produto" | "variacao", botao: HTMLButtonElement) {
    // No iPhone (Safari/PWA), o áudio precisa nascer dentro do toque que abre
    // o leitor, antes de o chunk sob demanda montar.
    destravarAudioDoLeitor();
    // Nem todo navegador foca um botão clicado; o hook restaura o foco daqui.
    botao.focus({ preventScroll: true });
    setLeitorAberto(alvo);
  }
  const [priceError, setPriceError] = useState("");
  const [costError, setCostError] = useState("");
  const [originalPriceError, setOriginalPriceError] = useState("");
  const [stockError, setStockError] = useState("");
  const [previewMode, setPreviewMode] = useState<"card" | "page">("card");
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [showHelpModal, setShowHelpModal] = useState(false);
  const [activeDetailTab, setActiveDetailTab] = useState<
    "description" | "reviews" | "questions"
  >("description");
  const [previewImgIndex, setPreviewImgIndex] = useState(0);
  const [previewSelectedVariants, setPreviewSelectedVariants] = useState<
    Record<string, string>
  >({});

  // Image Adjustment and Quality state variables
  const [imageMetadata, setImageMetadata] = useState<
    Record<
      string,
      {
        width: number;
        height: number;
        status:
          | "loading"
          | "excellent"
          | "warning_aspect"
          | "warning_res"
          | "good"
          | "erro";
      }
    >
  >({});
  const evaluatedImagesRef = useRef(new Map<string, symbol | null>());
  // #98 (ADMIN-060): guarda o setTimeout de navegação pós-sucesso para poder
  // cancelá-lo se o admin sair da tela antes dos 1,5s — sem isto, onNavigate
  // dispara mesmo com o componente já desmontado.
  const successTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const montadoRef = useRef(true);
  const [isAdjusterOpen, setIsAdjusterOpen] = useState(false);
  const [destinoDoRecorte, setDestinoDoRecorte] = useState<
    (AlvoDaFoto & FotoDaGaleria) | null
  >(null);
  const adjustingImgUrl = destinoDoRecorte?.url ?? "";
  const [sessaoDoRecorte, setSessaoDoRecorte] = useState<symbol | null>(null);
  const sessaoDoRecorteRef = useRef<symbol | null>(null);
  const { images, [GALERIA_LOCAL]: galeriaLocal } = formData;
  const galeriaAtual = useMemo(
    () => galeriaDoFormulario({ images, [GALERIA_LOCAL]: galeriaLocal }),
    [images, galeriaLocal],
  );
  const galeriaAtualRef = useRef(galeriaAtual);
  // A peça que voltou sem tamanho (20261642000000) só entra numa variação
  // LIGADA e já GRAVADA: as do produto como o banco o devolveu, nunca as da
  // edição em curso (uma variação nova ainda não existe no banco).
  const tamanhosDaPeca = useMemo<TamanhoDaPeca[]>(() => {
    const ligadas: Array<{ id: string; name?: string; value?: string }> = (
      currentProduct?.variants ?? []
    ).filter(
      (v: { id?: string; active?: boolean }) =>
        v.active && typeof v.id === "string" && !v.id.startsWith("temp-"),
    );
    const grupos = new Set(ligadas.map((v) => v.name ?? ""));
    return ligadas.map((v) => ({
      id: v.id,
      rotulo:
        grupos.size > 1
          ? `${v.name ?? ""} ${v.value ?? ""}`.trim()
          : (v.value ?? v.name ?? ""),
    }));
  }, [currentProduct]);
  useLayoutEffect(() => {
    galeriaAtualRef.current = galeriaAtual;
  }, [galeriaAtual]);
  const fecharRecorte = useCallback(() => {
    sessaoDoRecorteRef.current = null;
    setIsAdjusterOpen(false);
    setSessaoDoRecorte(null);
    setDestinoDoRecorte(null);
  }, []);
  const solicitarFechamentoDoRecorte = useRef<(() => boolean) | null>(null);
  const [isUploadingAdjusted, setIsUploadingAdjusted] = useState(false);
  const [isUploadingImages, setIsUploadingImages] = useState(false);
  const cancelarEnvioRef = useRef<(() => void) | null>(null);
  const envioDeFotosEmAndamentoRef = useRef(false);
  // "Foto 1 de 3" do lote em andamento, para o aviso do botão desligado.
  const [progressoDoEnvio, setProgressoDoEnvio] = useState<{
    atual: number;
    total: number;
  } | null>(null);
  // Fotos que estouraram o prazo ou falharam: ficam na tela com "Tentar de
  // novo"/"Remover" e NUNCA entram em `isValid` -- não impedem salvar.
  const [fotosComFalha, setFotosComFalha] = useState<FotoComFalha[]>([]);
  // Reutiliza o ID após prazo sem resposta — inclusive após F5, recuperado do
  // rascunho de "Novo produto". A próxima tela sem rascunho começa sem ID.
  const idDoProdutoNovoRef = useRef<string | null>(null);
  // Depois de confirmado, não publica nem escreve na chave de rascunho de novo.
  const produtoNovoJaCriadoRef = useRef(false);
  // O produto foi criado, mas as variações não gravaram: elas só existem no
  // rascunho. Enquanto não restaura (ou descarta), Salvar não finge sucesso e o
  // salvamento automático não troca o rascunho por um sem a grade.
  const [variacoesPendentes, setVariacoesPendentes] = useState(false);
  const restaurarPendenteRef = useRef<(() => void) | null>(null);
  // A grade do rascunho pendente AINDA não está no banco, mesmo depois de
  // "Restaurar" (que só a devolve ao formulário). Enquanto o formulário tiver
  // variação nova (`temp-…`) vinda dela, o salvamento automático regrava o
  // rascunho com a marca `variacoesPendentes`; sem isso, sair sem salvar e voltar
  // (ou tocar Salvar sem restaurar) perdia a grade. Cai ao descartar ou quando a
  // grade grava (o salvar apaga o rascunho e a tela segue).
  const gradeDoRascunhoPendenteRef = useRef(false);
  // Ao abrir o produto havia um rascunho antigo e ela ainda não decidiu (nem
  // Restaurar nem Descartar). Enquanto isso o salvamento automático NÃO grava:
  // a primeira edição, 1 s depois, trocava o rascunho antigo (fotos já enviadas,
  // variações digitadas) pelo que está na tela, e ele se perdia sem aviso. O
  // aviso fica na tela até ela decidir (não some sozinho nem por gesto) e cai
  // sozinho ao sair da tela ou quando o rascunho deixa de existir (salvou).
  // Estado para o salvamento automático rodar de novo na decisão; ref para o
  // desmonte, que precisa saber se há aviso para tirar.
  const [ofertaDeRascunhoPendente, setOfertaDeRascunhoPendente] =
    useState(false);
  const ofertaDeRascunhoPendenteRef = useRef(false);
  // A chave do rascunho que o salvamento automático gravou NESTA abertura: só
  // ele pode apagá-la ao voltar ao que está no banco (o rascunho que já estava
  // lá antes fica esperando a decisão dela).
  const gravouRascunhoRef = useRef<string | null>(null);
  // O produto NOVO abriu com um rascunho recuperado: nesse caso `initialData`
  // é o próprio rascunho, e "voltar a igualar initialData" quer dizer "voltou
  // ao que foi recuperado" -- não "não tem mais nada a guardar". Enquanto ela
  // não salva nem toca em Descartar, o rascunho fica (guardado o que está na
  // tela, que é o recuperado).
  const rascunhoRecuperadoRef = useRef<string | null>(null);
  // Um salvar desta tela JÁ gravou o produto no caminho de duas etapas (produto,
  // depois grade) e pode ter terminado pela metade. O banco então já tem valores
  // que a tela não registrou em `initialData`: voltar um campo ao valor de
  // abertura não é "não mexi". Ligado, o próximo salvar manda tudo (como antes
  // de mandar só o que mudou) em vez de comparar com a abertura.
  const salvarAnteriorGravouProdutoRef = useRef(false);
  // O salvar foi recusado porque outro aparelho mexeu no produto e a tela trocou
  // o produto-base (`setInitialData`). O efeito de recuperar rascunho depende de
  // `initialData` e rodaria de novo, oferecendo restaurar o que a lojista já tem
  // na tela, por cima do aviso do conflito. Ligado, a PRÓXIMA rodada dele sai
  // sem oferecer (e desliga).
  const pularOfertaDeRascunhoRef = useRef(false);
  // A peça que voltou sem tamanho foi somada a um tamanho pelo aviso do topo
  // (20261642000000): o banco somou 1 nele e avançou a versão do produto. A
  // tela relê o produto e, se a ÚNICA mudança é o estoque desse tamanho, passa
  // a mostrar o estoque novo e a usar a versão nova — o Salvar seguinte não é
  // recusado e o resto do que a lojista digitou fica. Qualquer outra mudança
  // (outro aparelho no meio), releitura que falhou ou salvar em curso: nada
  // muda aqui, e a conferência de versão do Salvar segue recusando como antes
  // (ver `soMudouOEstoqueDaVariacao`). Os estados vêm por ref: a releitura
  // termina depois do clique, e a lojista pode ter digitado nesse meio-tempo.
  const estadoParaAPecaRef = useRef({
    currentProduct,
    formData,
    initialData,
    deletedVariantIds,
    salvando: isSubmitting || showSuccess,
  });
  useLayoutEffect(() => {
    estadoParaAPecaRef.current = {
      currentProduct,
      formData,
      initialData,
      deletedVariantIds,
      salvando: isSubmitting || showSuccess,
    };
  });
  const releituraDaPecaRef = useRef(0);
  const aoSomarAPeca = useCallback(
    async (variantId: string) => {
      if (!productId) return;
      const minha = ++releituraDaPecaRef.current;
      let atual: Product | null = null;
      try {
        atual = await fetchProduct(productId);
      } catch {
        atual = null;
      }
      if (!montadoRef.current || minha !== releituraDaPecaRef.current) return;
      const estado = estadoParaAPecaRef.current;
      const base: Product | null = estado.currentProduct;
      if (
        !atual ||
        !base ||
        base.id !== atual.id ||
        estado.salvando ||
        estado.deletedVariantIds.includes(variantId)
      )
        return;
      const camposDaBase = camposDoFormularioDoProduto(base);
      const camposDoBanco = camposDoFormularioDoProduto(atual);
      if (!soMudouOEstoqueDaVariacao(camposDaBase, camposDoBanco, variantId))
        return;
      const noBanco = camposDoBanco.variants.find((v) => v.id === variantId);
      const naAbertura = estado.initialData.variants.find(
        (v) => v.id === variantId,
      );
      const naTela = estado.formData.variants.find((v) => v.id === variantId);
      if (!noBanco || !naAbertura || !naTela) return;
      const estoque = noBanco.stockIncrement;
      // A conferência do preço usa a sua própria versão: os preços do banco
      // são os mesmos da base (conferido acima), então ela avança junto — a
      // não ser que esteja esperando a confirmação de um conflito de preço.
      if (versaoDosPrecosRef.current === base.updatedAt)
        versaoDosPrecosRef.current = atual.updatedAt;
      pularOfertaDeRascunhoRef.current = true;
      setCurrentProduct(atual);
      setInitialData((abertura) =>
        comOEstoqueDaVariacao(abertura, variantId, estoque),
      );
      setFormData((tela) => comOEstoqueDaVariacao(tela, variantId, estoque));
      if (
        (naTela.stockIncrement || 0) !== (naAbertura.stockIncrement || 0) &&
        (naTela.stockIncrement || 0) !== estoque
      ) {
        toast.warning(
          avisoDoEstoqueDigitadoTrocado(
            naTela.value || naTela.name,
            naTela.stockIncrement || 0,
            estoque,
          ),
          { duration: 15000 },
        );
      }
    },
    [productId, fetchProduct],
  );
  const [imageUploadStep, setImageUploadStep] = useState<
    "compressing" | "uploading" | "idle"
  >("idle");
  const isImageUploading = isUploadingImages || isUploadingAdjusted;
  const [isDragging, setIsDragging] = useState(false);

  const [showPhotoGuide, setShowPhotoGuide] = useState(false);
  const [expandedHelp, setExpandedHelp] = useState<Record<string, boolean>>({});
  const algumGuiaExpandido = Object.values(expandedHelp).some(Boolean);

  // Voltar do celular com leitor, prévia, recorte, ajuda ou uma janela do
  // formulário (variação, grade, categoria) aberto fecha SÓ a camada (mesmo
  // esquema da tela de Banners): ao abrir empurra uma entrada de histórico na
  // mesma URL; fechar por qualquer caminho a consome, a não ser que o próprio
  // navegador já tenha feito isso (Voltar físico).
  const camadaAberta =
    renomearPendente !== null ||
    variantToDelete !== null ||
    leitorAberto !== null ||
    isPreviewOpen ||
    isAdjusterOpen ||
    showHelpModal ||
    showPhotoGuide ||
    algumGuiaExpandido ||
    showVariantForm ||
    showGradeForm ||
    showCategoryForm ||
    gerenciandoCategorias ||
    escolhendoCategoria;
  // Veredito e aviso do código de barras são da checagem desta abertura.
  const cancelarVariacao = useCallback(() => {
    limparRascunhosDaVariacao();
    aguardandoDescargaDaVariacaoRef.current = false;
    setAcaoDaVariacaoAposDescarga(null);
    setPerguntandoDescarteDaVariacao(false);
    setVariantCodigoBarrasError("");
    setVariantCodigoBarrasAvisoRede("");
    setLeitorAberto(null);
    setShowVariantForm(false);
    setEditingVariant(null);
  }, [limparRascunhosDaVariacao]);
  // Conta cada abrir/fechar da janela de variação. O "Religar" do aviso de
  // opção guardada vive 10 s: só fecha a janela se ela ainda é a MESMA que o
  // mostrou — nesse meio-tempo a lojista pode ter aberto outra variação, e
  // fechá-la perderia o que ela está digitando.
  const aberturaDaVariacaoRef = useRef(0);
  useEffect(() => {
    aberturaDaVariacaoRef.current += 1;
  }, [showVariantForm]);
  const dialogoDaVariacaoRef = useRef<HTMLDivElement>(null);
  const telaDeComputador = useTelaDeComputador();
  const { altura: tecladoDaVariacao, alturaVisivel: alturaVisivelDaVariacao } =
    useAlturaDoTeclado();
  const variacaoComTeclado = !telaDeComputador && tecladoDaVariacao > 0;
  useEffect(() => {
    if (!showVariantForm) return;
    const origem = document.activeElement;
    const dialogo = dialogoDaVariacaoRef.current;
    if (dialogo) (controlesDoDialogo(dialogo)[0] ?? dialogo).focus();
    return () => {
      if (origem instanceof HTMLElement && origem.isConnected) origem.focus();
    };
  }, [showVariantForm]);
  useEffect(() => {
    if (!showVariantForm || telaDeComputador) return;
    let timer: number | undefined;
    const aoFocar = (evento: FocusEvent) => {
      const alvo = evento.target;
      if (!(alvo instanceof HTMLElement)) return;
      if (alvo.tagName !== "INPUT" && alvo.tagName !== "TEXTAREA") return;
      if (!dialogoDaVariacaoRef.current?.contains(alvo)) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(
        () => alvo.scrollIntoView?.({ block: "nearest" }),
        150,
      );
    };
    document.addEventListener("focusin", aoFocar);
    return () => {
      document.removeEventListener("focusin", aoFocar);
      window.clearTimeout(timer);
    };
  }, [showVariantForm, telaDeComputador]);
  useEffect(() => {
    if (!showVariantForm || !variacaoComTeclado) return;
    const ativo = document.activeElement;
    if (!(ativo instanceof HTMLElement)) return;
    if (ativo.tagName !== "INPUT" && ativo.tagName !== "TEXTAREA") return;
    if (!dialogoDaVariacaoRef.current?.contains(ativo)) return;
    ativo.scrollIntoView?.({ block: "nearest" });
  }, [showVariantForm, variacaoComTeclado, tecladoDaVariacao]);
  const entradaDaCamadaRef = useRef(false);
  // Fechar pelo botão da camada devolve a entrada com `history.back()`, e o
  // `popstate` dele chega DEPOIS. Se o desvio do Voltar já tivesse sido zerado,
  // o App trataria esse Voltar como "sair do cadastro" e, com o formulário
  // mexido, abriria "Alterações Não Salvas" (cujo "Descartar" apaga o rascunho).
  // Por isso, até o `popstate` chegar fica registrado um desvio de uso único que
  // só engole esse Voltar e se desfaz. `engolidorRef` guarda qual é o vigente:
  // o prazo e a reabertura só desfazem ELE, nunca um desvio de camada nova.
  const engolidorRef = useRef<(() => void) | null>(null);
  const prazoDoEngolidorRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const onSetBackOverrideRef = useRef(onSetBackOverride);
  onSetBackOverrideRef.current = onSetBackOverride;
  const soltarEngolidor = useCallback(() => {
    if (prazoDoEngolidorRef.current !== null) {
      clearTimeout(prazoDoEngolidorRef.current);
      prazoDoEngolidorRef.current = null;
    }
    engolidorRef.current = null;
  }, []);
  useEffect(() => {
    if (camadaAberta) {
      // Reabriu antes do `popstate` da devolução anterior: o desvio da camada
      // nova (abaixo) toma o lugar do engolidor, que não pode mais agir.
      soltarEngolidor();
      // Uma entrada serve ao conjunto de camadas. Mas um Voltar físico a
      // consome mesmo com outra camada por baixo (o leitor abre DENTRO da
      // janela de variação): nesse caso o topo já não é nosso e a camada que
      // sobrou precisa de entrada nova, senão o Voltar seguinte sairia da tela.
      if (
        !entradaDaCamadaRef.current ||
        window.history.state?.modal !== "produto"
      ) {
        window.history.pushState(
          { ...window.history.state, modal: "produto" },
          "",
          window.location.pathname + window.location.search,
        );
        entradaDaCamadaRef.current = true;
      }
      const reporEntrada = () => {
        if (window.history.state?.modal !== "produto") {
          window.history.pushState(
            { ...window.history.state, modal: "produto" },
            "",
            window.location.pathname + window.location.search,
          );
        }
      };
      onSetBackOverride?.(() => () => {
        // A de cima primeiro: confirmações (renomear/excluir variação), leitor,
        // recorte, prévia, as janelas do formulário e por fim a ajuda.
        if (renomearPendente) setRenomearPendente(null);
        else if (variantToDelete) setVariantToDelete(null);
        else if (leitorAberto !== null) setLeitorAberto(null);
        else if (isAdjusterOpen) {
          if (ajusteEmAndamentoRef.current) {
            // O Voltar físico já gastou a entrada da camada: repõe, senão o
            // próximo Voltar (envio falhou ou estourou o prazo) sairia da tela.
            reporEntrada();
            return;
          }
          const solicitar = solicitarFechamentoDoRecorte.current;
          if (!solicitar) fecharRecorte();
          else if (solicitar()) reporEntrada();
        } else if (isPreviewOpen) setIsPreviewOpen(false);
        else if (showVariantForm) {
          if (solicitarFechamentoDaVariacao.current()) reporEntrada();
        } else if (showGradeForm) {
          const solicitar = solicitarFechamentoDaGrade.current;
          if (!solicitar) setShowGradeForm(false);
          else if (solicitar()) reporEntrada();
        } else if (showCategoryForm) {
          const solicitar = solicitarFechamentoDaCategoria.current;
          if (!solicitar) setShowCategoryForm(false);
          else if (solicitar()) reporEntrada();
        } else if (gerenciandoCategorias) {
          const solicitar =
            solicitarFechamentoDoGerenciadorDeCategorias.current;
          if (!solicitar) setGerenciandoCategorias(false);
          else if (solicitar()) reporEntrada();
        } else if (escolhendoCategoria) setEscolhendoCategoria(false);
        else if (showPhotoGuide) setShowPhotoGuide(false);
        else if (algumGuiaExpandido) setExpandedHelp({});
        else setShowHelpModal(false);
      });
      return;
    }
    if (entradaDaCamadaRef.current) {
      entradaDaCamadaRef.current = false;
      if (window.history.state?.modal === "produto") {
        // A entrada ainda é nossa: devolvê-la com o desvio que engole o Voltar.
        if (onSetBackOverride) {
          const engolidor = () => {
            soltarEngolidor();
            onSetBackOverride(null);
          };
          engolidorRef.current = engolidor;
          onSetBackOverride(() => engolidor);
          // Rede de segurança: se o `popstate` nunca chegar, o engolidor não
          // pode ficar preso para engolir um Voltar FUTURO.
          prazoDoEngolidorRef.current = setTimeout(() => {
            prazoDoEngolidorRef.current = null;
            if (engolidorRef.current !== engolidor) return;
            engolidorRef.current = null;
            onSetBackOverride(null);
          }, 1500);
        }
        window.history.back();
        return;
      }
      // O Voltar físico já consumiu a entrada (e o desvio da camada rodou):
      // nada a devolver, é só desfazer o desvio.
    }
    onSetBackOverride?.(null);
  }, [
    camadaAberta,
    renomearPendente,
    variantToDelete,
    leitorAberto,
    isAdjusterOpen,
    fecharRecorte,
    isPreviewOpen,
    showVariantForm,
    showGradeForm,
    showCategoryForm,
    gerenciandoCategorias,
    escolhendoCategoria,
    showPhotoGuide,
    algumGuiaExpandido,
    onSetBackOverride,
    soltarEngolidor,
  ]);
  // Sair da tela: nada de desvio (nem engolidor) sobrando no App.
  useEffect(
    () => () => {
      soltarEngolidor();
      onSetBackOverrideRef.current?.(null);
    },
    [soltarEngolidor],
  );

  const toggleHelp = (key: string) => {
    setExpandedHelp((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  // Um produto so pode ter UM grupo de variacao -- ver `um-grupo-de-variacao.ts`.
  // Enquanto nao ha nenhuma variante, sugerir os grupos comuns ajuda; a partir
  // da primeira, sugerir "Tamanho" a quem ja escolheu "Cor" seria convidar
  // para o estado que a trava logo abaixo recusa.
  const gruposJaUsados = formData.variants.map((v) => v.name).filter(Boolean);
  const suggestedAttributes = Array.from(
    new Set(
      gruposJaUsados.length > 0
        ? gruposJaUsados
        : ["Cor", "Tamanho", "Voltagem", "Capacidade", "Material"],
    ),
  ).filter(Boolean);
  // Os valores que OUTRAS linhas do produto já gravam para um atributo ("azul",
  // em "cor"): ao TOCAR uma bolinha, o seletor usa essa grafia, porque a loja
  // compara o texto exato e "azul" + "Azul" viram duas cores. A linha em edição
  // não conta (senão não haveria caminho para corrigir a caixa dela).
  const valoresGravadosDoAtributo = (atributo: string): string[] => {
    const chave = atributo.trim().toLowerCase();
    if (chave === "") return [];
    return formData.variants
      .filter((v) => !editingVariant || v.id !== editingVariant.id)
      .flatMap((v) => dividirEmAtributos(v.name, v.value))
      .filter((par) => par.name.trim().toLowerCase() === chave)
      .map((par) => par.value.trim())
      .filter((valor) => valor !== "");
  };
  const produtoTemGrupoDemais = temGrupoDemais(formData.variants);
  // O rótulo do botão que empilha mais uma dimensão. O exemplo é a outra
  // metade da dupla mais comum e só aparece DEPOIS de a lojista escolher a
  // primeira (antes disso o "Tamanho" já está à vista nas peças de cima).
  const nomeDoUltimoAtributo = variantFormData.pares.at(-1)?.name ?? "";
  const exemploDoProximoAtributo =
    tipoDoNome(nomeDoUltimoAtributo) === "Tamanho" ? "Cor" : "Tamanho";
  const rotuloDoMaisUmAtributo =
    nomeDoUltimoAtributo.trim() === ""
      ? "+ Outra coisa que muda"
      : `+ Outra coisa que muda (ex.: ${exemploDoProximoAtributo})`;
  // As OUTRAS opções já usam um tipo de um atributo só ("Tamanho"): mais uma
  // coisa que muda seria recusada pela trava no "Salvar variação". No lugar do
  // botão, a janela explica antes o caminho real.
  const gruposDasOutrasVariacoes = gruposDeVariacao(
    formData.variants.filter((v) => v.id !== editingVariant?.id),
  );
  const tipoUnicoDasOutras =
    gruposDasOutrasVariacoes.length === 1 &&
    !gruposDasOutrasVariacoes[0].includes(SEPARADOR_DE_ATRIBUTOS)
      ? gruposDasOutrasVariacoes[0]
      : null;
  const algumaVariacaoJaSalva = formData.variants.some(
    (v) => !v.id.startsWith("temp-"),
  );

  const avaliarFoto = useCallback((url: string) => {
    // Só a tentativa mais recente desta URL pode concluir a avaliação.
    const tentativa = Symbol();
    evaluatedImagesRef.current.set(url, tentativa);
    setImageMetadata((prev) => ({
      ...prev,
      [url]: { width: 0, height: 0, status: "loading" },
    }));

    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (evaluatedImagesRef.current.get(url) !== tentativa) return;
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      const ratio = w / h;
      const res = w * h;

      let status: "excellent" | "warning_aspect" | "warning_res" | "good" =
        "good";

      if (res < 600 * 600) {
        status = "warning_res";
      } else if (
        (ratio < 0.7 || ratio > 0.9) &&
        (ratio < 0.95 || ratio > 1.05)
      ) {
        status = "warning_aspect";
      } else if (res >= 1000 * 1000) {
        status = "excellent";
      }

      setImageMetadata((prev) => ({
        ...prev,
        [url]: { width: w, height: h, status },
      }));
    };
    img.onerror = () => {
      if (evaluatedImagesRef.current.get(url) !== tentativa) return;
      setImageMetadata((prev) => ({
        ...prev,
        [url]: { width: 0, height: 0, status: "erro" },
      }));
    };
    img.src = url;
  }, []);

  useEffect(() => {
    formData.images.forEach((url) => {
      if (!evaluatedImagesRef.current.has(url)) avaliarFoto(url);
    });
  }, [avaliarFoto, formData.images]);

  // Lock body scroll when variant or category forms are open
  useEffect(() => {
    if (showVariantForm || showCategoryForm || showGradeForm) {
      document.body.classList.add("admin-modal-open");
      return () => {
        document.body.classList.remove("admin-modal-open");
      };
    }
  }, [showVariantForm, showCategoryForm, showGradeForm]);

  const openAdjuster = (foto: FotoDaGaleria) => {
    const sessao = Symbol();
    sessaoDoRecorteRef.current = sessao;
    setSessaoDoRecorte(sessao);
    setDestinoDoRecorte({ ...foto, lote: galeriaAtual.lote });
    setIsAdjusterOpen(true);
  };

  // Trava contra o toque duplo em "Salvar Ajuste": `isUploadingAdjusted` (o
  // botão desligado) só liga DEPOIS de o recorte baixar a foto de novo e gerar
  // o arquivo, e esta função rodava de novo nessa janela, mandando o recorte
  // duas vezes e deixando o primeiro arquivo órfão no armazenamento. Um ref
  // vale no mesmo instante (mesmo padrão do banner, AdminBannersView).
  const ajusteEmAndamentoRef = useRef(false);

  const handleAdjustConfirm = async (croppedBlob: Blob) => {
    const sessaoValida = () =>
      montadoRef.current &&
      sessaoDoRecorte !== null &&
      sessaoDoRecorte === sessaoDoRecorteRef.current;
    if (!sessaoValida() || !destinoDoRecorte) return;
    if (indiceDaFoto(galeriaAtualRef.current, destinoDoRecorte) < 0) {
      fecharRecorte();
      return;
    }
    if (ajusteEmAndamentoRef.current) return;
    ajusteEmAndamentoRef.current = true;
    // A foto original, medida ANTES do envio: o recorte é estirado até
    // 1000 x 1250 sem aviso, então o arquivo novo tem pixels de sobra que não
    // existiam na foto. "Resolução baixa" e "Boa qualidade" valem para o que a
    // foto TEM de verdade e o recorte herda (nunca vira "Excelente" de graça).
    // Os demais avisos (proporção) o recorte resolve, e quem mede é a avaliação
    // normal do arquivo novo.
    // eslint-disable-next-line security/detect-object-injection -- chave é a URL de uma foto da própria lista do formulário, não entrada de usuário.
    const statusDaFotoAntiga = imageMetadata[adjustingImgUrl]?.status;
    const statusHerdado =
      statusDaFotoAntiga === "warning_res" || statusDaFotoAntiga === "good"
        ? statusDaFotoAntiga
        : null;
    setIsUploadingAdjusted(true);

    const file = arquivoDaImagemRecortada(croppedBlob, "product-image-");
    const loadingToast = toast.loading("Enviando imagem recortada...");

    const fim = marcarOperacaoSensivel("upload-de-foto-do-produto");
    try {
      // Mesmo prazo das fotos novas: o botão Publicar fica desligado enquanto
      // este envio roda, e um upload que nunca responde o prenderia.
      // Se o upload terminar DEPOIS do prazo, a tela já deu o envio por falha:
      // o objeto que ele gravou é apagado (não fica órfão no armazenamento).
      const urls = await comPrazo(
        uploadProductImages([file], { piramide: gerarPiramide }),
        PRAZO_POR_FOTO_MS,
        undefined,
        (urlsTardias) => {
          void descartarFotosDoProduto(urlsTardias ?? []);
        },
      );
      if (urls && urls.length > 0) {
        const newUrl = urls[0];
        if (
          !sessaoValida() ||
          indiceDaFoto(galeriaAtualRef.current, destinoDoRecorte) < 0
        ) {
          toast.dismiss(loadingToast);
          void descartarFotosDoProduto(urls);
          if (sessaoValida()) fecharRecorte();
          return;
        }
        // Com aviso herdado, a URL nova entra como "já avaliada" ANTES de entrar
        // na lista: senão o efeito de avaliação (que roda a cada mudança de
        // `formData.images`) mede os pixels esticados e grava "Excelente" por
        // cima. Sem aviso herdado, ele a avalia sozinho.
        if (statusHerdado) evaluatedImagesRef.current.set(newUrl, null);
        setFormData((prev) => {
          const galeria = galeriaDoFormulario(prev);
          const indiceAtual = indiceDaFoto(galeria, destinoDoRecorte);
          if (indiceAtual < 0) return prev;
          const itens = galeria.itens.map((foto, indice) =>
            indice === indiceAtual ? { ...foto, url: newUrl } : foto,
          );
          // A variação guarda a URL, não a miniatura. Se outra cópia da
          // mesma URL ficou na galeria, o vínculo continua como estava.
          const moverVinculos = !itens.some(
            (foto) => foto.url === adjustingImgUrl,
          );
          return {
            ...comGaleria(prev, galeria, itens),
            variants: moverVinculos
              ? prev.variants.map((v) =>
                  v.imageUrl === adjustingImgUrl
                    ? { ...v, imageUrl: newUrl }
                    : v,
                )
              : prev.variants,
          };
        });

        if (statusHerdado) {
          // Tamanho real do arquivo novo, aviso da foto original.
          const img = new Image();
          const medida = (
            width: number,
            height: number,
            status: typeof statusHerdado | "erro",
          ) => {
            if (evaluatedImagesRef.current.get(newUrl) !== null) return;
            setImageMetadata((prev) => ({
              ...prev,
              [newUrl]: { width, height, status },
            }));
          };
          img.onload = () =>
            medida(img.naturalWidth, img.naturalHeight, statusHerdado);
          img.onerror = () => medida(0, 0, "erro");
          img.src = newUrl;
        }

        toast.success("Imagem ajustada com sucesso!", { id: loadingToast });
        fecharRecorte();
      } else {
        throw new Error("Upload returned empty list");
      }
    } catch (error) {
      console.error("Error uploading adjusted image:", error);
      toast.error("Erro ao salvar imagem ajustada", {
        id: loadingToast,
        description:
          error instanceof PrazoEsgotado
            ? "O envio demorou demais. Confira a conexão e tente de novo."
            : undefined,
      });
    } finally {
      fim();
      setIsUploadingAdjusted(false);
      ajusteEmAndamentoRef.current = false;
    }
  };

  useEffect(() => {
    limparRascunhosDoForm();
    aguardandoDescargaDoFormRef.current = false;
    setAcaoDoFormAposDescarga(null);
  }, [productId, limparRascunhosDoForm]);

  useEffect(() => {
    if (!productId) return;
    let ativa = true;
    const loadProduct = async () => {
      setIsLoading(true);
      // PAINEL-06: distinguir "não existe" de "não consegui carregar".
      // Antes: fetchProduct engolia erro de rede e devolvia null —
      // a view dizia "não encontrado" e expulsava o lojista.
      let product: ReturnType<typeof fetchProduct> extends Promise<infer T>
        ? T
        : never = null;
      try {
        product = await fetchProduct(productId);
      } catch (err) {
        if (!ativa) return;
        console.error("[ProductForm] Erro ao carregar produto:", err);
        toast.error("Erro ao carregar produto. Verifique a conexão.");
        setIsLoading(false);
        // B3 da 2a revisao: SEM isto, o formulario vazio renderizava
        // normalmente — e Salvar com currentProduct null chamava
        // updateProduct com o objeto inteiro, APAGANDO os dados do
        // produto real (imagem_urls=[], custo=null, sold=0).
        // B3: currentProduct ja esta null (produto nao carregou) —
        // handleSubmit usa currentProduct para decidir update vs insert,
        // entao um save daqui seria um INSERT vazio, nao um UPDATE
        // destrutivo. Mas para nao deixar o lojista parado num form que
        // parece editavel, a tela de erro deve ocupar o render inteiro.
        return;
      }
      if (!ativa) return;
      if (product) {
        const productFields = camposDoFormularioDoProduto(product);
        setFormData(productFields);
        setInitialData(productFields);
        setIsPromoActive(!!product.originalPrice);
        setCurrentProduct(product);
        versaoDosPrecosRef.current = product.updatedAt;
        setConflitoDePrecosComGrade(null);
        salvarAnteriorGravouProdutoRef.current = false;
      } else {
        toast.error("Produto não encontrado");
        onNavigate("admin-products");
      }
      setIsLoading(false);
    };
    void loadProduct();
    return () => {
      ativa = false;
    };
  }, [productId, fetchProduct, onNavigate]);
  // Draft recovery on mount for new products
  useEffect(() => {
    // O código que o balcão leu e não achou ("Cadastrar produto" no aviso).
    // Toda abertura o toma, para um toque antigo não sobrar para a seguinte;
    // só o produto NOVO sem rascunho o usa (rascunho começado vale mais).
    const codigoDoBalcao = tomarCodigoParaCadastro();
    if (!productId) {
      idDoProdutoNovoRef.current = null;
      produtoNovoJaCriadoRef.current = false;
      rascunhoRecuperadoRef.current = null;
      const chaveDoRascunho = chaveDoRascunhoDoProduto(userId);
      // Rascunho com mais de 7 dias já sai daqui descartado (vira `null`).
      const savedDraft = chaveDoRascunho
        ? lerRascunhoVigenteDoProduto(chaveDoRascunho)
        : null;
      if (savedDraft && chaveDoRascunho) {
        try {
          const parsed = JSON.parse(savedDraft);
          const draftFields = {
            name: parsed.name || "",
            description: parsed.description || "",
            price: parsed.price || "",
            costPrice: parsed.costPrice || "",
            originalPrice: parsed.originalPrice || "",
            stock: parsed.stock || "",
            estoqueMinimo: parsed.estoqueMinimo || "",
            category: parsed.category || "",
            images: soFotosReais(parsed.images),
            freeShipping: !!parsed.freeShipping,
            isBestseller: !!parsed.isBestseller,
            isActive: parsed.isActive !== false,
            metaTitle: parsed.metaTitle || "",
            metaDescription: parsed.metaDescription || "",
            sku: parsed.sku || "",
            codigoBarras: parsed.codigoBarras || "",
            variants: Array.isArray(parsed.variants)
              ? parsed.variants.map(esvaziarEstoqueInvalidoDoRascunho)
              : [],
            weightKg: parsed.weightKg || "",
            widthCm: parsed.widthCm || "",
            heightCm: parsed.heightCm || "",
            lengthCm: parsed.lengthCm || "",
          };
          idDoProdutoNovoRef.current = lerUuidValido(parsed.idDoFormulario);
          setFormData(draftFields);
          setInitialData(draftFields);
          rascunhoRecuperadoRef.current = chaveDoRascunho;
          if (draftFields.category)
            setCategoriaDoRascunho(draftFields.category);
          setIsPromoActive(!!parsed.originalPrice);
          if (draftFields.variants.length > 0) {
            setChaveDasVariacoes((chave) => chave + 1);
          }

          toast.success("Rascunho recuperado automaticamente!", {
            description:
              "Você pode continuar editando o produto de onde parou.",
            action: {
              label: "Descartar",
              onClick: () => {
                rascunhoRecuperadoRef.current = null;
                idDoProdutoNovoRef.current = null;
                gravouRascunhoRef.current = null;
                apagarRascunhoDoProdutoPelaChave(chaveDoRascunho);
                const emptyFields = {
                  name: "",
                  description: "",
                  price: "",
                  costPrice: "",
                  originalPrice: "",
                  stock: "",
                  estoqueMinimo: "",
                  category: "",
                  images: [] as string[],
                  freeShipping: false,
                  isBestseller: false,
                  isActive: true,
                  metaTitle: "",
                  metaDescription: "",
                  sku: "",
                  codigoBarras: "",
                  variants: [] as ProductVariant[],
                  weightKg: "",
                  widthCm: "",
                  heightCm: "",
                  lengthCm: "",
                };
                setFormData(emptyFields);
                setInitialData(emptyFields);
                setIsPromoActive(false);
                toast.info("Rascunho descartado.");
              },
            },
            duration: 6000,
          });
        } catch (e) {
          console.error("[AdminProductFormView] Failed to parse draft:", e);
        }
      } else if (codigoDoBalcao) {
        setFormData((prev) => ({ ...prev, codigoBarras: codigoDoBalcao }));
      }
      setDraftChecked(true);
    } else {
      idDoProdutoNovoRef.current = null;
      produtoNovoJaCriadoRef.current = false;
    }
  }, [productId, userId]);

  // Draft recovery on mount for existing products
  useEffect(() => {
    if (pularOfertaDeRascunhoRef.current) {
      pularOfertaDeRascunhoRef.current = false;
      return;
    }
    // Tira o aviso do rascunho antigo e solta o salvamento automático. Só age
    // se há oferta pendente (não toca no `toast` à toa).
    const retirarOfertaDeRascunho = () => {
      if (!ofertaDeRascunhoPendenteRef.current) return;
      ofertaDeRascunhoPendenteRef.current = false;
      setOfertaDeRascunhoPendente(false);
      toast.dismiss(ID_DA_OFERTA_DE_RASCUNHO_ANTIGO);
    };
    if (productId && !isLoading) {
      const draftKey = chaveDoRascunhoDoProduto(userId, productId);
      // Rascunho com mais de 7 dias já sai daqui descartado (vira `null`).
      const savedDraft = draftKey
        ? lerRascunhoVigenteDoProduto(draftKey)
        : null;
      if (savedDraft && draftKey) {
        try {
          const lido = JSON.parse(savedDraft);
          // O rascunho que o cadastro trouxe (a grade ficou sem resposta) não
          // tem base: a dele é o produto sem variação nenhuma (ver
          // `comABaseDoCadastro`). Sem isso, a grade que gravou mesmo sem
          // resposta sumia da tela ao restaurar e o Salvar a inseria de novo.
          const doCadastro = ehRascunhoPendenteDoCadastro(lido);
          // O que ela não editou fica como está no banco de hoje (ver
          // `rascunhoSobreOBancoDeHoje`): restaurar não desfaz o que outra
          // pessoa mudou depois.
          const {
            campos: parsed,
            bancoMudou,
            camposEmConflito,
          } = rascunhoSobreOBancoDeHoje(comABaseDoCadastro(lido), initialData);
          // O que ela e outro aparelho mudaram: o dela volta, e ela confere.
          const avisoDosCamposEmConflito =
            avisoDeCamposEmConflito(camposEmConflito);

          // ESTOQUE NÃO SE RESTAURA. O número de estoque (do produto e de cada
          // variação) que o rascunho guardou ficou velho no dia em que uma
          // venda o descontou no banco; restaurá-lo e salvar devolvia a peça
          // vendida à prateleira. O estoque vem sempre de `initialData` (o
          // banco de hoje); o resto do rascunho volta. Variação NOVA (`temp-…`)
          // mantém o que foi digitado, mas não o estoque que só copiou da ficha.

          // A GRADE. A lista de exclusões da tela não entra no rascunho: a
          // variação que ela excluiu e o rascunho já não tem seguiria à venda
          // depois de "Restaurar" + "Salvar" (e o estoque gravado seria a soma
          // sem ela). O produto-base do rascunho diz o que foi exclusão DELA
          // (`apagar`) e o que veio de outro aparelho e ela nunca viu
          // (`manter`: volta ao formulário, nunca é apagada em silêncio). A
          // que ela excluiu e outro aparelho mexeu depois (`alteradas`) também
          // volta: o salvar confere a versão da abertura, que já inclui a
          // mudança, e a apagaria sem conflito.
          const {
            apagar: exclusoesDaLojista,
            manter: voltamDoBanco,
            alteradas: alteradasEmOutroAparelho,
          } = variacoesExcluidasNoRascunho(parsed, initialData.variants);
          // A troca de valor que um salvar já gravou sem resposta se reconhece
          // contra a BASE do rascunho (o valor que a tela tinha ao abrir).
          const variacoesDaBase: ProductVariant[] = Array.isArray(
            parsed.baseDoRascunho?.variants,
          )
            ? parsed.baseDoRascunho.variants
            : [];
          const trocasJaFeitas = Array.isArray(parsed.variants)
            ? trocasJaGravadasNoBanco(
                parsed.variants,
                variacoesDaBase,
                initialData.variants,
              )
            : [];
          const variacoesDoRascunho = Array.isArray(parsed.variants)
            ? variacoesDoRascunhoComEstoqueDoBanco(
                parsed.variants,
                initialData.variants,
                variacoesDaBase,
                {
                  atual: initialData.stock,
                  naBase: parsed.baseDoRascunho?.stock,
                },
              )
            : initialData.variants;
          const estoqueDoRascunhoDiferia = estoqueDoRascunhoDifereDoBanco(
            parsed,
            initialData,
            variacoesDoRascunho,
          );
          const gradeRestaurada = juntarVariacoesDeOutroAparelho(
            variacoesDoRascunho,
            Array.isArray(parsed.variants) ? voltamDoBanco : [],
          );
          const variacoesRestauradas = gradeRestaurada.variants;
          // No rascunho do cadastro, a combinação repetida é a grade que o
          // próprio cadastro gravou sem resposta (não "outro aparelho"), e só
          // o que o banco tem FORA dela é mudança feita depois do rascunho.
          const gradeDoCadastroJaSalva =
            doCadastro && gradeRestaurada.repetidas;
          const identidadesDoRascunho = new Set(
            variacoesDoRascunho
              .filter((v) => v.id.startsWith("temp-"))
              .map(chaveDaIdentidade),
          );
          const vieramDepoisDoRascunho = doCadastro
            ? voltamDoBanco.filter(
                (v) => !identidadesDoRascunho.has(chaveDaIdentidade(v)),
              )
            : voltamDoBanco;

          // Only prompt if the draft actually contains modified data compared to DB (initialData)
          const draftFields = {
            name: parsed.name ?? initialData.name,
            description: parsed.description ?? initialData.description,
            price: parsed.price ?? initialData.price,
            costPrice: parsed.costPrice ?? initialData.costPrice,
            originalPrice: parsed.originalPrice ?? initialData.originalPrice,
            // A soma do que FICA ligado (o cálculo da tela); sem variação
            // ligada nos dois lados, o do banco de hoje. Desligar a grade
            // toda zera: o rascunho não pode gravar estoque sem variação.
            stock: formComVariacoes(initialData, variacoesRestauradas).stock,
            estoqueMinimo: parsed.estoqueMinimo ?? initialData.estoqueMinimo,
            category: parsed.category ?? initialData.category,
            images: soFotosReais(parsed.images ?? initialData.images),
            freeShipping:
              parsed.freeShipping !== undefined
                ? !!parsed.freeShipping
                : initialData.freeShipping,
            isBestseller:
              parsed.isBestseller !== undefined
                ? !!parsed.isBestseller
                : initialData.isBestseller,
            isActive:
              parsed.isActive !== undefined
                ? !!parsed.isActive
                : initialData.isActive,
            metaTitle: parsed.metaTitle ?? initialData.metaTitle,
            metaDescription:
              parsed.metaDescription ?? initialData.metaDescription,
            sku: parsed.sku ?? initialData.sku,
            codigoBarras: parsed.codigoBarras ?? initialData.codigoBarras,
            variants: variacoesRestauradas,
            weightKg: parsed.weightKg ?? initialData.weightKg,
            widthCm: parsed.widthCm ?? initialData.widthCm,
            heightCm: parsed.heightCm ?? initialData.heightCm,
            lengthCm: parsed.lengthCm ?? initialData.lengthCm,
          };

          const isDraftDifferent = isProductFormDirty(draftFields, initialData);

          // A exclusão que não valeu (a variação mudou em outro aparelho) deixa
          // o formulário igual ao banco, mas o rascunho tem de ser oferecido
          // para o aviso sair: apagá-lo aqui seria perder a exclusão dela em
          // silêncio, com a variação seguindo à venda.
          if (
            isDraftDifferent ||
            gradeRestaurada.repetidas ||
            alteradasEmOutroAparelho.length > 0
          ) {
            // Grade que só existe neste rascunho (o produto foi criado e as
            // variações não gravaram): o aviso fica até ela decidir. Se todas
            // as combinações dela já estão no banco, nada está pendente: o
            // Salvar não pode dizer que "ainda não foram salvas".
            const pendente =
              parsed.variacoesPendentes === true &&
              variacoesRestauradas.some((v) => v.id.startsWith("temp-"));
            // Decidiu (Restaurar ou Descartar): o salvamento automático volta
            // a gravar. Idempotente.
            const decidiuOfertaDeRascunho = () => {
              ofertaDeRascunhoPendenteRef.current = false;
              setOfertaDeRascunhoPendente(false);
            };
            const restaurar = () => {
              decidiuOfertaDeRascunho();
              setVariacoesPendentes(false);
              restaurarPendenteRef.current = null;
              setFormData(draftFields);
              if (gradeRestaurada.repetidas) {
                toast.warning(
                  gradeDoCadastroJaSalva
                    ? AVISO_VARIACOES_JA_SALVAS
                    : AVISO_COMBINACAO_JA_CRIADA,
                );
              }
              const avisoDasAlteradas =
                avisoDeVariacoesAlteradasEmOutroAparelho(
                  alteradasEmOutroAparelho,
                );
              if (avisoDasAlteradas) toast.warning(avisoDasAlteradas);
              for (const feita of trocasJaFeitas) {
                toast.warning(fraseDaTrocaGuardada(feita), { duration: 15000 });
              }
              // As que ela excluiu saem do banco quando ela salvar (a RPC só
              // apaga o que vem em `p_apagar`).
              if (exclusoesDaLojista.length > 0) {
                setDeletedVariantIds((prev) => [
                  ...new Set([...prev, ...exclusoesDaLojista]),
                ]);
              }
              // A categoria que o rascunho trouxe e o produto já não tem: confere.
              if (
                draftFields.category &&
                !mesmaCategoria(draftFields.category, initialData.category)
              ) {
                setCategoriaDoRascunho(draftFields.category);
              }
              setIsPromoActive(!!draftFields.originalPrice);
              if (draftFields.variants.length > 0) {
                setChaveDasVariacoes((chave) => chave + 1);
              }
              toast.success(
                "Rascunho restaurado!",
                estoqueDoRascunhoDiferia
                  ? { description: AVISO_ESTOQUE_NAO_RESTAURADO }
                  : undefined,
              );
            };
            setVariacoesPendentes(pendente);
            gradeDoRascunhoPendenteRef.current = pendente;
            restaurarPendenteRef.current = pendente ? restaurar : null;
            // O rascunho antigo espera a decisão: até lá o salvamento
            // automático não grava por cima dele (a grade pendente já tem a
            // trava própria, `variacoesPendentes`).
            ofertaDeRascunhoPendenteRef.current = !pendente;
            setOfertaDeRascunhoPendente(!pendente);
            const descartar = () => {
              decidiuOfertaDeRascunho();
              setVariacoesPendentes(false);
              gradeDoRascunhoPendenteRef.current = false;
              restaurarPendenteRef.current = null;
              localStorage.removeItem(draftKey);
              toast.info("Rascunho descartado.");
            };
            toast.info("Rascunho não salvo encontrado para este produto", {
              description: `Deseja restaurar as alterações que você fez anteriormente?${
                estoqueDoRascunhoDiferia
                  ? ` ${AVISO_ESTOQUE_NAO_RESTAURADO}`
                  : ""
              }${gradeDoCadastroJaSalva && !pendente ? ` ${DESCRICAO_VARIACOES_JA_SALVAS}` : ""}${
                bancoMudou || vieramDepoisDoRascunho.length > 0
                  ? ` ${AVISO_PRODUTO_ALTERADO_DEPOIS}`
                  : ""
              }${avisoDosCamposEmConflito ? ` ${avisoDosCamposEmConflito}` : ""}`,
              action: { label: "Restaurar", onClick: restaurar },
              // O rascunho antigo NÃO fecha por gesto (`dismissible: false`,
              // abaixo), e no Sonner 2.0.8 o `cancel` comum sai sem chamar o
              // onClick num aviso assim: lá o Descartar é um botão próprio,
              // que decide ANTES de fechar (`toast.dismiss` fecha sem olhar o
              // dismissible). O aviso da grade pendente segue com o comum.
              cancel: pendente ? (
                { label: "Descartar", onClick: descartar }
              ) : (
                <button
                  type="button"
                  data-button=""
                  data-cancel=""
                  className={CLASSES_DO_BOTAO_CANCELAR_DO_AVISO}
                  onClick={() => {
                    descartar();
                    toast.dismiss(ID_DA_OFERTA_DE_RASCUNHO_ANTIGO);
                  }}
                >
                  Descartar
                </button>
              ),
              // O aviso fica até a decisão: não some em 10 s (o que deixava o
              // rascunho sem dono e o salvamento automático o sobrescrevia) e
              // não fecha por gesto — só Restaurar ou Descartar.
              duration: Number.POSITIVE_INFINITY,
              ...(pendente
                ? { id: ID_DO_AVISO_DA_GRADE_PENDENTE }
                : { id: ID_DA_OFERTA_DE_RASCUNHO_ANTIGO, dismissible: false }),
            });
          } else {
            // Draft matches database state, clean it up
            setVariacoesPendentes(false);
            gradeDoRascunhoPendenteRef.current = false;
            localStorage.removeItem(draftKey);
          }
        } catch (e) {
          console.error(
            "[AdminProductFormView] Failed to parse edit draft:",
            e,
          );
        }
      } else {
        // Sem rascunho (ela salvou e a chave foi apagada, ou ele já não
        // existe): um aviso de uma rodada anterior não pode ficar oferecendo o
        // que já não há, nem manter o salvamento automático parado.
        retirarOfertaDeRascunho();
      }
      setDraftChecked(true);
    }
  }, [productId, isLoading, initialData, userId]);

  // Os avisos que não somem sozinhos (grade pendente e rascunho antigo à espera
  // de decisão) não sobrevivem à tela.
  useEffect(
    () => () => {
      if (restaurarPendenteRef.current) {
        toast.dismiss(ID_DO_AVISO_DA_GRADE_PENDENTE);
      }
      if (ofertaDeRascunhoPendenteRef.current) {
        toast.dismiss(ID_DA_OFERTA_DE_RASCUNHO_ANTIGO);
      }
    },
    [],
  );

  // O que a janela de variação tinha ao ABRIR (nova, herdando o estoque, ou a
  // linha carregada para edição). Abrir e fechar a janela zera. Sem isto, o que
  // a lojista digita na janela e ainda não salvou não contava como alteração, e
  // uma atualização do app podia recarregar a página por cima dele.
  const [variacaoAoAbrir, setVariacaoAoAbrir] = useState<string | null>(null);
  useEffect(() => {
    setVariacaoAoAbrir(
      showVariantForm ? assinaturaDaVariacao(variantFormData) : null,
    );
    if (!showVariantForm) {
      limparRascunhosDaVariacao();
    }
    // Só a abertura/fechamento da janela tira a foto: o que se digita depois
    // é justamente o que se compara com ela.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showVariantForm]);
  const variacaoMexida =
    showVariantForm &&
    variacaoAoAbrir !== null &&
    assinaturaDaVariacao(variantFormData) !== variacaoAoAbrir;

  const pedirFechamentoDaVariacao = () => {
    if (perguntandoDescarteDaVariacao) {
      setPerguntandoDescarteDaVariacao(false);
      return true;
    }
    if (variacaoMexida || temRascunhoDaVariacao) {
      setPerguntandoDescarteDaVariacao(true);
      return true;
    }
    cancelarVariacao();
    return false;
  };
  solicitarFechamentoDaVariacao.current = pedirFechamentoDaVariacao;

  useEffect(() => {
    if (productId || !isSubmitting || !onSetPublicacaoEmAndamento) return;
    onSetPublicacaoEmAndamento(true);
    return () => onSetPublicacaoEmAndamento(false);
  }, [productId, isSubmitting, onSetPublicacaoEmAndamento]);

  const [gradeMexida, setGradeMexida] = useState(false);
  // Nome/ícone em digitação na folha "Nova categoria" (ainda não criada).
  const [categoriaMexida, setCategoriaMexida] = useState(false);
  // Renomeação digitada ou gravação em andamento em "Gerenciar categorias".
  const [gerenciadorDeCategoriasMexido, setGerenciadorDeCategoriasMexido] =
    useState(false);

  const formularioSujo =
    isProductFormDirty(formData, initialData) ||
    // Foto subindo ou que não subiu só existe nesta tela. Depois de salvar, quem
    // publicou sem ela já decidiu.
    (!showSuccess && (isImageUploading || fotosComFalha.length > 0)) ||
    temRascunhoDoForm ||
    variacaoMexida ||
    temRascunhoDaVariacao ||
    gradeMexida ||
    categoriaMexida ||
    gerenciadorDeCategoriasMexido;

  // Prevent leaving with unsaved changes
  useEffect(() => {
    onSetDirty?.(formularioSujo);
  }, [formularioSujo, onSetDirty]);

  useEffect(() => () => onSetDirty?.(false), [onSetDirty]);

  useEffect(() => {
    // Validar SKU
    if (formData.sku) {
      const hasSpecialChars = /[^A-Z0-9-]/i.test(formData.sku);
      if (hasSpecialChars) {
        setSkuError(
          "O código interno deve conter apenas letras, números e hífens.",
        );
      } else {
        setSkuError("");
      }
    } else {
      setSkuError("");
    }
  }, [formData.sku]);

  useEffect(() => {
    // C5.2: formato do código de barras do PRODUTO e duplicidade dele contra
    // as variações na tela — sem rede. A duplicidade ENTRE variações é
    // calculada à parte (`variacaoComCodigoBarrasDuplicado`) para não mostrar
    // erro no campo do produto-pai enquanto a lojista inverte códigos entre
    // duas variações (ex.: P ↔ M). A duplicidade contra o CATÁLOGO inteiro mora
    // em `conferirCodigoNoBanco` (chamada no blur), que escreve em
    // `codigoBarrasErroRede`, um estado À PARTE: se estivesse aqui, qualquer
    // mudança em `formData.variants` (editar o estoque de uma variação, por
    // exemplo) apagaria sozinha o aviso "já está em outro produto" que o blur
    // tinha acabado de achar.
    const normalizado = normalizarCodigoBarras(formData.codigoBarras);
    if (normalizado && !REGEX_CODIGO_BARRAS.test(normalizado)) {
      setCodigoBarrasErroLocal(MSG_CODIGO_BARRAS_FORMATO_INVALIDO);
      return;
    }
    const duplicadoComProduto =
      !!normalizado &&
      formData.variants.some(
        (variante) =>
          normalizarCodigoBarras(variante.codigoBarras || "") === normalizado,
      );
    setCodigoBarrasErroLocal(
      duplicadoComProduto ? MSG_CODIGO_BARRAS_DUPLICADO_NA_TELA : "",
    );
  }, [formData.codigoBarras, formData.variants]);

  const variacaoComCodigoBarrasDuplicado = useMemo(() => {
    const vistos = new Set<string>();
    for (const variante of formData.variants) {
      const codigoVariante = normalizarCodigoBarras(
        variante.codigoBarras || "",
      );
      if (!codigoVariante) continue;
      if (vistos.has(codigoVariante)) return true;
      vistos.add(codigoVariante);
    }
    return false;
  }, [formData.variants]);

  const variacaoComSkuDuplicado = useMemo(() => {
    const vistos = new Set<string>();
    for (const variante of formData.variants) {
      const skuVariante = variante.sku
        ? variante.sku.trim().toUpperCase().replace(/\s+/g, "-")
        : "";
      if (!skuVariante) continue;
      if (vistos.has(skuVariante)) return true;
      vistos.add(skuVariante);
    }
    return false;
  }, [formData.variants]);

  useEffect(() => {
    // O código do produto mudou: o veredito de rede anterior (achado no
    // blur de ANTES) ficou velho. Só um blur novo decide de novo — ver
    // `conferirCodigoNoBanco`.
    donoDoErroDeRedeDoProdutoRef.current = null;
    setCodigoBarrasErroRede("");
    setCodigoBarrasAvisoRede("");
  }, [formData.codigoBarras]);

  useEffect(() => {
    // Se o erro de rede do produto apontava para uma variação DESTE produto,
    // excluir ou trocar o código dessa variação na mesma tela libera o erro
    // sem apagar erros vindos de outros produtos.
    const dono = donoDoErroDeRedeDoProdutoRef.current;
    if (!dono) return;
    const excluida = deletedVariantIds.includes(dono.variantId);
    const varianteNaTela = formData.variants.find(
      (v) => v.id === dono.variantId,
    );
    const liberouNaTela =
      varianteNaTela !== undefined &&
      normalizarCodigoBarras(varianteNaTela.codigoBarras || "") !== dono.codigo;
    if (excluida || liberouNaTela) {
      donoDoErroDeRedeDoProdutoRef.current = null;
      setCodigoBarrasErroRede("");
    }
  }, [deletedVariantIds, formData.variants]);

  useEffect(() => {
    // Mesmo formato acima, para o código de barras da VARIANTE em edição no
    // modal. A duplicidade dela contra o produto e as outras variações só
    // aparece depois de "Efetivar Variante" (quando ela entra em
    // `formData.variants` e o efeito de cima recalcula) — este efeito cobre
    // só o formato, e o mesmo estado é reaproveitado por
    // `conferirCodigoNoBanco` para o achado de rede (alvo "variacao").
    const normalizado = normalizarCodigoBarras(variantFormData.codigoBarras);
    setVariantCodigoBarrasError(
      normalizado && !REGEX_CODIGO_BARRAS.test(normalizado)
        ? MSG_CODIGO_BARRAS_FORMATO_INVALIDO
        : "",
    );
    setVariantCodigoBarrasAvisoRede("");
  }, [variantFormData.codigoBarras]);

  // C5.2: duplicidade pelo CATÁLOGO inteiro, pela MESMA RPC que o PDV usa
  // para bipar no balcão (AdminPdvView.tsx:170-179) — chamada ao sair do
  // campo (blur) e, mais tarde (C5.3), depois de uma leitura pela câmera.
  // Import DINÂMICO de propósito: esta view não tinha outro motivo para
  // carregar o cliente Supabase (os hooks de dados fazem isso por trás), e
  // um import ESTÁTICO aqui derrubaria os sete testes desta tela que não
  // mockam "@/lib/supabase" — o módulo real lança sem as variáveis de
  // ambiente do Supabase (`src/lib/env.ts`), medido nesta tarefa.
  // Devolve "" quando o código está livre (ou é o próprio registro conferido,
  // ou a rede falhou — nada que bloqueie) e a MENSAGEM de duplicado quando a
  // RPC o encontra em outro produto/variação. Escreve nos estados de erro
  // para o blur continuar tendo o mesmo efeito de sempre; o retorno é quem
  // permite ao handleSubmit ESPERAR o veredito antes de gravar (ressalva da
  // revisão: sem isso, salvar durante uma checagem em voo gravava antes da
  // resposta). `idDaVariacao` é o id do registro conferido quando o alvo é
  // variação: no modal, `editingVariant?.id`; no salvar, o id de cada
  // variação do formulário.
  async function conferirCodigoNoBanco(
    codigoNormalizado: string,
    alvo: "produto" | "variacao",
    idDaVariacao?: string,
    prazoMs?: number,
  ): Promise<string> {
    const setErroDeRede =
      alvo === "produto"
        ? setCodigoBarrasErroRede
        : setVariantCodigoBarrasError;
    const setAviso =
      alvo === "produto"
        ? setCodigoBarrasAvisoRede
        : setVariantCodigoBarrasAvisoRede;

    setAviso("");
    if (!codigoNormalizado) {
      if (alvo === "produto") donoDoErroDeRedeDoProdutoRef.current = null;
      setErroDeRede("");
      return "";
    }

    try {
      const { supabase } = await clienteDoBanco();
      const consulta = supabase.rpc("buscar_por_codigo_barras", {
        p_codigo: codigoNormalizado,
      });
      // Com prazo, estourar cai no `catch` abaixo, igual a uma rede que falhou.
      const { data, error } = prazoMs
        ? await comPrazo(Promise.resolve(consulta), prazoMs)
        : await consulta;
      if (error) throw error;
      const resposta = data as unknown as RespostaDoCodigo;

      if (!resposta.encontrado || !resposta.produto) {
        if (alvo === "produto") donoDoErroDeRedeDoProdutoRef.current = null;
        setErroDeRede("");
        return "";
      }

      // A variação apagada ou cujo código já mudou nesta tela (troca P ↔ M ou
      // migração para o produto-pai) ainda carrega o valor antigo no banco até
      // o salvar. `salvarProdutoComGrade` libera a variação antes de gravar o
      // novo dono; se a variação veio de OUTRO aparelho (fora da tela e fora da
      // fila de exclusão), continua bloqueando.
      const noSalvar = prazoMs !== undefined;
      const idDoProdutoAtual = productId ?? idDoProdutoNovoRef.current;
      const idDaVariacaoDona = resposta.variante?.variant_id ?? "";
      if (
        resposta.origem === "variante" &&
        idDaVariacaoDona !== "" &&
        deletedVariantIds.includes(idDaVariacaoDona)
      ) {
        if (alvo === "produto") donoDoErroDeRedeDoProdutoRef.current = null;
        setErroDeRede("");
        return "";
      }
      if (
        resposta.origem === "variante" &&
        !!idDoProdutoAtual &&
        resposta.produto.id === idDoProdutoAtual &&
        idDaVariacaoDona !== ""
      ) {
        const donaNaTela = formData.variants.find(
          (v) => v.id === idDaVariacaoDona,
        );
        if (donaNaTela) {
          const liberouNaTela =
            normalizarCodigoBarras(donaNaTela.codigoBarras || "") !==
            codigoNormalizado;
          // No blur do modal de variação, isenta a irmã que está na tela para
          // permitir inverter P ↔ M (o efeito local segue travando o salvar
          // enquanto os dois campos estiverem iguais). No salvar exige que a
          // irmã já tenha soltado o código.
          if (liberouNaTela || (alvo === "variacao" && !noSalvar)) {
            if (alvo === "produto") donoDoErroDeRedeDoProdutoRef.current = null;
            setErroDeRede("");
            return "";
          }
        }
      }
      if (
        alvo === "variacao" &&
        resposta.origem === "produto" &&
        !!idDoProdutoAtual &&
        resposta.produto.id === idDoProdutoAtual &&
        normalizarCodigoBarras(formData.codigoBarras) !== codigoNormalizado
      ) {
        setErroDeRede("");
        return "";
      }

      const idDoProprio = alvo === "produto" ? idDoProdutoAtual : idDaVariacao;
      const ehOProprio =
        alvo === "produto"
          ? resposta.origem === "produto" &&
            !!idDoProprio &&
            resposta.produto.id === idDoProprio
          : resposta.origem === "variante" &&
            idDoProprio != null &&
            resposta.variante?.variant_id === idDoProprio;

      if (ehOProprio) {
        if (alvo === "produto") donoDoErroDeRedeDoProdutoRef.current = null;
        setErroDeRede("");
        return "";
      }

      let mensagem = `Este código já está em ${resposta.produto.nome}`;
      if (resposta.origem === "variante" && resposta.variante) {
        mensagem += `, variação ${resposta.variante.nome}: ${resposta.variante.valor}`;
      }
      if (alvo === "produto") {
        donoDoErroDeRedeDoProdutoRef.current =
          resposta.origem === "variante" &&
          !!idDoProdutoAtual &&
          resposta.produto.id === idDoProdutoAtual &&
          idDaVariacaoDona !== ""
            ? { variantId: idDaVariacaoDona, codigo: codigoNormalizado }
            : null;
      }
      setErroDeRede(mensagem);
      return mensagem;
    } catch (erro) {
      // Rede/RPC fora do ar: NÃO há veredito, então NÃO bloqueia — o índice
      // único do banco só cobre a COLISÃO na hora de gravar (23505 vira
      // mensagem amigável pela C5.1), não esta checagem em voo; quem fecha a
      // corrida com o salvar é o await no início do handleSubmit. Só avisa,
      // discreto, para o lojista tentar de novo.
      console.warn(
        "[AdminProductFormView] Não consegui conferir o código de barras agora:",
        erro,
      );
      setAviso("Não consegui conferir agora.");
      return "";
    }
  }

  function aoSairDoCampoDeCodigoDeBarras(
    valorBruto: string,
    alvo: "produto" | "variacao",
    idDaVariacao?: string,
  ): void {
    const normalizado = normalizarCodigoBarras(valorBruto);
    // Formato inválido já tem o próprio erro (efeito acima); chamar a RPC
    // aqui só teria a resposta assíncrona chegando depois e sobrescrevendo
    // esse erro local, sem nenhuma corrida clara para decidir quem venceu.
    if (!normalizado || !REGEX_CODIGO_BARRAS.test(normalizado)) return;
    void conferirCodigoNoBanco(normalizado, alvo, idDaVariacao);
  }

  // C5.3 — a câmera achou um código: preenche o campo do alvo certo (o
  // produto ou a variação em edição no modal), fecha o leitor e dispara a
  // MESMA checagem de duplicidade do onBlur (C5.2) — uma leitura é, para
  // este formulário, equivalente a digitar o código e sair do campo.
  function aoLerCodigoDeBarras(leitura: { codigo: string }): void {
    const normalizado = normalizarCodigoBarras(leitura.codigo);
    if (leitorAberto === "produto") {
      setFormData((prev) => ({ ...prev, codigoBarras: normalizado }));
    } else if (leitorAberto === "variacao") {
      setVariantFormData((prev) => ({ ...prev, codigoBarras: normalizado }));
    }
    const alvo = leitorAberto ?? "produto";
    setLeitorAberto(null);
    aoSairDoCampoDeCodigoDeBarras(
      normalizado,
      alvo,
      alvo === "variacao" ? editingVariant?.id : undefined,
    );
  }

  // O teto de preço vale para valor NOVO ou que ela mexeu. Produto antigo já
  // acima do teto, com o campo intocado, segue editável (e esse campo nem viaja
  // no salvar: ver `camposQueMudaram`).
  const valorNovoOuMexido = useCallback(
    (atual: string, inicial: string) => !productId || atual !== inicial,
    [productId],
  );

  useEffect(() => {
    // Validar Preço de Venda
    const price = Number.parseFloat(formData.price);
    if (formData.price && formData.price !== "-" && Number.isNaN(price)) {
      setPriceError("Use um preço válido, como 1.250,00.");
    } else if (formData.price && (Number.isNaN(price) || price <= 0)) {
      setPriceError("Preço de venda deve ser maior que zero.");
    } else if (
      acimaDoTetoDePreco(price) &&
      valorNovoOuMexido(formData.price, initialData.price)
    ) {
      setPriceError(mensagemDePrecoAcimaDoTeto("O preço de venda"));
    } else {
      setPriceError("");
    }
  }, [formData.price, initialData.price, valorNovoOuMexido]);

  useEffect(() => {
    // Validar Preço de Custo
    const price = Number.parseFloat(formData.price) || 0;
    const cost = Number.parseFloat(formData.costPrice);
    if (formData.costPrice && Number.isNaN(cost)) {
      setCostError("Use um preço válido, como 1.250,00.");
    } else if (formData.costPrice && !Number.isNaN(cost)) {
      if (cost < 0) {
        setCostError("Preço de custo não pode ser negativo.");
      } else if (
        acimaDoTetoDePreco(cost) &&
        valorNovoOuMexido(formData.costPrice, initialData.costPrice)
      ) {
        setCostError(mensagemDePrecoAcimaDoTeto("O preço de custo"));
      } else if (price > 0 && cost >= price) {
        setCostError(
          "Aviso: Preço de custo é maior ou igual ao preço de venda (prejuízo!).",
        );
      } else {
        setCostError("");
      }
    } else {
      setCostError("");
    }
  }, [
    formData.costPrice,
    formData.price,
    initialData.costPrice,
    valorNovoOuMexido,
  ]);

  useEffect(() => {
    // Validar Preço Original (De:)
    const price = Number.parseFloat(formData.price) || 0;
    const orig = Number.parseFloat(formData.originalPrice);
    if (isPromoActive && formData.originalPrice && Number.isNaN(orig)) {
      setOriginalPriceError("Use um preço válido, como 1.250,00.");
    } else if (isPromoActive && formData.originalPrice && !Number.isNaN(orig)) {
      // Mesma regra do TruthGate (opções ativas sem olhar estoque) para a variação barata esgotada não travar a edição.
      const menorPreco =
        price > 0
          ? Math.min(
              price,
              ...precosPossiveis(
                { price, originalPrice: orig, variants: formData.variants },
                false,
              ),
            )
          : price;
      if (
        acimaDoTetoDePreco(orig) &&
        valorNovoOuMexido(formData.originalPrice, initialData.originalPrice)
      ) {
        setOriginalPriceError(
          mensagemDePrecoAcimaDoTeto('O preço de antes ("De")'),
        );
      } else if (orig <= menorPreco) {
        setOriginalPriceError(
          'Preço de antes ("De") deve ser maior que o preço de venda.',
        );
      } else {
        setOriginalPriceError("");
      }
    } else {
      setOriginalPriceError("");
    }
  }, [
    formData.originalPrice,
    formData.price,
    formData.variants,
    initialData.originalPrice,
    isPromoActive,
    valorNovoOuMexido,
  ]);

  useEffect(() => {
    // Validar Estoque
    const stock = Number(formData.stock);
    if (
      productId &&
      formData.variants.length === 0 &&
      formData.stock.trim() === ""
    ) {
      setStockError("Informe o estoque: digite 0 ou mais.");
    } else if (
      formData.stock &&
      (!/^\d+$/.test(formData.stock) ||
        !Number.isSafeInteger(stock) ||
        stock < 0)
    ) {
      // Cada causa com a sua frase: dizer "maior ou igual a zero" para 2,5
      // parece erro da tela. Negativo pede zero ou mais; grande demais diz o
      // teto; o resto (decimal, expoente) pede número inteiro.
      setStockError(
        stock < 0
          ? "O estoque deve ser maior ou igual a zero."
          : Number.isInteger(stock) && stock > ESTOQUE_MAXIMO_DO_PRODUTO
            ? MENSAGEM_ESTOQUE_ACIMA_DO_TETO
            : MENSAGEM_ESTOQUE_MINIMO_INVALIDO,
      );
    } else if (
      stock > ESTOQUE_MAXIMO_DO_PRODUTO &&
      (!productId || estoqueDoProdutoFoiMexido(formData, initialData))
    ) {
      // O mesmo teto do salvar. Produto que já está acima dele e cujo estoque
      // ela não mexeu segue editável: só o estoque NOVO esbarra no teto.
      setStockError(MENSAGEM_ESTOQUE_ACIMA_DO_TETO);
    } else {
      setStockError("");
    }
  }, [formData, initialData, productId]);

  // Sync stock dynamically if there are active variants
  useEffect(() => {
    const activeVariants = formData.variants.filter((v) => v.active);
    if (activeVariants.length > 0) {
      const sum = activeVariants.reduce(
        (acc, v) => acc + (v.stockIncrement || 0),
        0,
      );
      if (formData.stock !== sum.toString()) {
        setFormData((prev) => ({ ...prev, stock: sum.toString() }));
      }
    }
  }, [formData.variants, formData.stock]);

  const gravarRascunhoPendenteRef = useRef<(() => void) | null>(null);
  const descartadoAoSairRef = useRef(false);

  useEffect(() => {
    descartadoAoSairRef.current = false;
    return aoDescartarRascunhoDoProduto((chave) => {
      if (chave === chaveDoRascunhoDoProduto(userId, productId)) {
        descartadoAoSairRef.current = true;
        gravarRascunhoPendenteRef.current = null;
        if (!productId) {
          idDoProdutoNovoRef.current = null;
          rascunhoRecuperadoRef.current = null;
        }
      }
    });
  }, [userId, productId]);

  // Draft auto-save on changes
  //
  // #98 (ADMIN-060): este efeito NÃO remove o rascunho que já estava lá ao
  // abrir — só o que ELE mesmo gravou (`gravouRascunhoRef`), quando o formulário
  // volta a ser igual ao banco. Antes do conserto, o
  // `else` chamava `localStorage.removeItem(draftKey)` sempre que
  // formData === initialData — que é EXATAMENTE o estado em que o formulário
  // nasce ao abrir um produto para edição (os dois vêm do mesmo `product`
  // carregado). Resultado: 1s depois de abrir a tela, o rascunho pendente
  // era apagado sozinho, enquanto o toast de recuperação ainda prometia 10s
  // para restaurar. Remoção só acontece por decisão explícita do usuário —
  // Restaurar ou Descartar, no efeito de verificação acima.
  //
  // #99 (revisão): uma versão anterior deste efeito também parava de SALVAR
  // enquanto o toast de rascunho pendente estivesse aberto (guarda
  // `draftResolvedRef.current`). O toast tem `duration: 10000` e nenhum
  // `onAutoClose`/`onDismiss` — se o admin não clicasse em Restaurar/
  // Descartar, a flag ficava presa em `false` pelo resto da sessão de edição
  // e o auto-save morria: as próximas edições nunca eram gravadas. Isso
  // trocava a perda de trabalho da #98 (rascunho velho apagado) por outra
  // (edições novas nunca salvas), no mesmo caminho.
  //
  // A guarda foi removida na época porque o Restaurar não relê o
  // `localStorage` (usa `draftFields`, do closure do toast) — o que escapou
  // dali é que o auto-save, ao gravar por cima, ERA o fim do rascunho antigo:
  // fotos já enviadas e variações digitadas se perdiam sem decisão dela
  // (08/11/2026). A guarda voltou, agora sem o defeito da #99: o aviso não some
  // sozinho nem por gesto (a decisão está sempre ao alcance) e a bandeira cai em
  // TODA saída — decidir, sair da tela, ou salvar (o rascunho some e o efeito
  // de verificação retira o aviso). Nada fica preso "pelo resto da sessão".
  useEffect(() => {
    gravarRascunhoPendenteRef.current = null;
    if (isLoading || !draftChecked) return;
    const isDirty = isProductFormDirty(formData, initialData);
    if (!isDirty) setFalhouAoGuardarRascunho(false);

    gravarRascunhoPendenteRef.current = () => {
      gravarRascunhoPendenteRef.current = null;
      // "Descartar e Sair" já apagou o rascunho desta tela antes do desmonte:
      // nunca regravar ao sair.
      if (descartadoAoSairRef.current) return;
      // Produto novo já criado (grade não gravou): o rascunho já foi para a
      // chave de edição dele, e esta chave NÃO pode ser recriada.
      if (!productId && produtoNovoJaCriadoRef.current) return;
      // Formulário com id provisório já gravado: um rascunho dele restauraria
      // a variação em dobro.
      if (precisaRecarregar) return;
      // Salvar em andamento: o formulário ainda não é o que vai ficar (pode
      // ser trocado pela releitura do banco), então nada dele vira rascunho.
      if (isSubmitting) return;
      // A grade que não gravou só existe no rascunho: não troca por outro.
      if (variacoesPendentes) return;
      // O rascunho antigo ainda espera a decisão dela: gravar agora o
      // sobrescreveria. Quando ela decidir, este efeito roda de novo.
      if (ofertaDeRascunhoPendente) return;
      const draftKey = chaveDoRascunhoDoProduto(userId, productId);
      // Armazenamento cheio (QuotaExceededError: descrição enorme, fotos em
      // rascunho) ou bloqueado não pode estourar do temporizador: ela segue
      // editando, só o rascunho em disco fica para trás — e, sem gravar,
      // `gravouRascunhoRef` não afirma que gravou. A próxima edição tenta de
      // novo. Mesmo cuidado de src/hooks/useVendaPresencial.ts.
      try {
        const idDoFormularioNovo =
          !productId && idDoProdutoNovoRef.current
            ? { idDoFormulario: idDoProdutoNovoRef.current }
            : {};
        if (isDirty && draftKey) {
          // Com o carimbo de quando foi guardado: o rascunho vence em 7 dias. Na
          // edição, com o produto-base: restaurar depois só usa o que ela editou.
          const gradePendente =
            gradeDoRascunhoPendenteRef.current &&
            formData.variants.some((v) => v.id.startsWith("temp-"));
          localStorage.setItem(
            draftKey,
            serializarRascunhoDoProduto({
              ...formData,
              ...idDoFormularioNovo,
              ...(productId ? { baseDoRascunho: initialData } : {}),
              ...(gradePendente ? { variacoesPendentes: true } : {}),
            }),
          );
          gravouRascunhoRef.current = draftKey;
          setFalhouAoGuardarRascunho(false);
        } else if (draftKey && gravouRascunhoRef.current === draftKey) {
          // Voltou a ser igual ao banco: o rascunho que ESTA abertura gravou não
          // tem mais o que oferecer.
          gravouRascunhoRef.current = null;
          if (
            rascunhoRecuperadoRef.current === draftKey &&
            localStorage.getItem(draftKey) !== null
          ) {
            // ...exceto o recuperado que ainda não foi salvo nem descartado
            // (salvar e Descartar já apagaram a chave: aí não há o que guardar).
            localStorage.setItem(
              draftKey,
              serializarRascunhoDoProduto({
                ...formData,
                ...idDoFormularioNovo,
              }),
            );
          } else {
            if (!productId) idDoProdutoNovoRef.current = null;
            localStorage.removeItem(draftKey);
          }
        }
      } catch (erro) {
        if (isDirty && draftKey) setFalhouAoGuardarRascunho(true);
        console.error("Erro ao guardar o rascunho do produto:", erro);
      }
    };
    const timer = setTimeout(() => gravarRascunhoPendenteRef.current?.(), 1000);

    return () => clearTimeout(timer);
  }, [
    formData,
    initialData,
    productId,
    isLoading,
    draftChecked,
    userId,
    precisaRecarregar,
    isSubmitting,
    variacoesPendentes,
    ofertaDeRascunhoPendente,
  ]);

  useEffect(() => {
    const gravarPendente = () => gravarRascunhoPendenteRef.current?.();
    const aoMudarVisibilidade = () => {
      if (document.visibilityState === "hidden") gravarPendente();
    };
    window.addEventListener("pagehide", gravarPendente);
    document.addEventListener("visibilitychange", aoMudarVisibilidade);
    return () => {
      gravarPendente();
      window.removeEventListener("pagehide", gravarPendente);
      document.removeEventListener("visibilitychange", aoMudarVisibilidade);
    };
  }, []);

  const processAndUploadImages = useCallback(
    async (arquivos: File[]) => {
      if (arquivos.length === 0 || envioDeFotosEmAndamentoRef.current) return;

      envioDeFotosEmAndamentoRef.current = true;
      let fim: (() => void) | undefined;
      try {
        // Liga o estado de envio e a proteção de atualização ANTES da conversão
        // HEIC: ela é assíncrona e, sem isso, Salvar ficava liberado durante a
        // decodificação e o produto gravava sem as fotos.
        setIsUploadingImages(true);
        setImageUploadStep("compressing");
        let envioCancelado = false;
        cancelarEnvioRef.current = () => {
          envioCancelado = true;
        };
        fim = marcarOperacaoSensivel("upload-de-foto-do-produto");
        // O tamanho conta por foto ORIGINAL; o total não, porque cada uma é
        // reduzida antes de subir. A quantidade entra até o máximo de fotos da galeria.
        // Sem tipo declarado, o tipo sai da extensão: senão a foto sobe crua.
        // HEIC/HEIF (iPhone) tenta decodificar e virar JPEG no aparelho; se não
        // abrir (Android), mantém a recusa amigável e nunca envia HEIC cru.
        const files: File[] = [];
        for (const file of arquivos) {
          if (!montadoRef.current || envioCancelado) return;
          if (ehHeic(file)) {
            const preparada = await prepararFoto(file);
            if (!montadoRef.current || envioCancelado) return;
            if (preparada.recusa !== null) toast.error(preparada.recusa);
            else files.push(preparada.arquivo);
            continue;
          }
          const recusa = recusaDeFoto(file);
          if (recusa) toast.error(recusa);
          else files.push(comTipoDaExtensao(file));
        }
        const vagas = Math.max(
          0,
          MAXIMO_DE_FOTOS_DO_PRODUTO - formData.images.length,
        );
        if (files.length === 0) return;
        if (vagas === 0) {
          toast.error(
            `Limite de imagens atingido: o produto já tem ${MAXIMO_DE_FOTOS_DO_PRODUTO} fotos. Remova uma para adicionar outra.`,
          );
          return;
        }

        setProgressoDoEnvio({ atual: 1, total: files.length });
        const loadingToast = toast.loading(
          `Comprimindo ${files.length} ${files.length === 1 ? "imagem" : "imagens"}...`,
        );
        const falhas: FotoComFalha[] = [];
        let enviadas = 0;
        let sobras = 0;
        // Fotos que o aparelho não abriu: já têm o próprio aviso vermelho, mas
        // não são "falha de envio" (não adianta tentar de novo a mesma foto).
        let ilegiveis = 0;
        // Uma foto por vez; se a rede falha, o restante fica para tentar de
        // novo, sem acumular um prazo de espera por foto.
        for (const [indice, file] of files.entries()) {
          if (!montadoRef.current || envioCancelado) break;
          if (enviadas === vagas) {
            sobras = files.length - indice;
            break;
          }
          setProgressoDoEnvio({ atual: indice + 1, total: files.length });
          setImageUploadStep("compressing");
          // Marca o estouro para a continuação ATRASADA não iniciar o upload
          // de uma foto que a tela já deu por falha (evita arquivo órfão no
          // armazenamento e um estado "uploading" depois do fim).
          let estourou = false;
          const cancelamento = new Promise<never>((_, rejeitar) => {
            cancelarEnvioRef.current = () => {
              envioCancelado = true;
              estourou = true;
              rejeitar(new EnvioCancelado());
            };
          });
          try {
            const url = await comPrazo(
              Promise.race([
                cancelamento,
                (async () => {
                  const comprimida = await compressProductImage(file);
                  if (estourou) throw new PrazoEsgotado(PRAZO_POR_FOTO_MS);
                  setImageUploadStep("uploading");
                  toast.loading(
                    `Enviando foto ${indice + 1} de ${files.length}...`,
                    { id: loadingToast },
                  );
                  // Com as 3 cópias reduzidas (miniaturas da loja grátis).
                  const urls = await uploadProductImages([comprimida], {
                    piramide: gerarPiramide,
                  });
                  if (!urls || urls.length === 0) {
                    throw new Error("Falha no upload.");
                  }
                  // O upload por baixo não aceita cancelamento. Se chegou
                  // depois do prazo OU do cancelamento, apaga só o que ele criou.
                  if (estourou) void descartarFotosDoProduto([urls[0]]);
                  return urls[0];
                })(),
              ]),
              PRAZO_POR_FOTO_MS,
              () => {
                estourou = true;
              },
            );
            setFormData((prev) => {
              const galeria = galeriaDoFormulario(prev);
              const id = galeria.proximoId;
              return comGaleria(
                prev,
                galeria,
                [...galeria.itens, { id, url }],
                id + 1,
              );
            });
            enviadas += 1;
          } catch (error) {
            console.error("[Upload] Process error:", error, file.name);
            if (error instanceof FotoIlegivel) {
              toast.error(
                `Não conseguimos abrir a foto "${file.name}". Salve como JPG ou PNG e tente de novo.`,
              );
              ilegiveis += 1;
              continue;
            }
            falhas.push({
              id: `${Date.now()}-${indice}-${file.name}`,
              file,
              motivo:
                error instanceof EnvioCancelado
                  ? "teve o envio cancelado"
                  : error instanceof PrazoEsgotado
                    ? "demorou demais"
                    : "não foi enviada",
            });
            for (const [restante, pendente] of files
              .slice(indice + 1)
              .entries()) {
              falhas.push({
                id: `${Date.now()}-pendente-${restante}-${pendente.name}`,
                file: pendente,
                motivo:
                  error instanceof EnvioCancelado
                    ? "teve o envio cancelado"
                    : "não foi enviada",
              });
            }
            break;
          } finally {
            cancelarEnvioRef.current = null;
          }
        }

        if (!montadoRef.current) {
          toast.dismiss(loadingToast);
          return;
        }
        if (sobras > 0) {
          toast.error(
            `${sobras} ${sobras === 1 ? "foto ficou" : "fotos ficaram"} de fora: o máximo é ${MAXIMO_DE_FOTOS_DO_PRODUTO} fotos por produto.`,
          );
        }
        const resumo = `${enviadas} de ${arquivos.length} fotos enviadas`;
        if (enviadas === arquivos.length) {
          toast.success(
            enviadas === 1
              ? "Foto enviada com sucesso"
              : "Fotos enviadas com sucesso",
            { id: loadingToast },
          );
        } else if (falhas.length === 0) {
          if (enviadas > 0) {
            const detalhe =
              sobras > 0
                ? `; o limite é ${MAXIMO_DE_FOTOS_DO_PRODUTO}`
                : ilegiveis > 0
                  ? `; ${ilegiveis} ${ilegiveis === 1 ? "não abriu" : "não abriram"}`
                  : "";
            toast.warning(`${resumo}${detalhe}.`, { id: loadingToast });
          } else {
            toast.dismiss(loadingToast);
          }
        } else {
          setFotosComFalha((prev) => [...prev, ...falhas]);
          toast.error(
            `${pluralizar(falhas.length, "foto não subiu", "fotos não subiram")} (de ${files.length - sobras}).`,
            {
              id: loadingToast,
              description: `${enviadas > 0 ? `${resumo}. ` : ""}Veja o aviso abaixo das fotos: dá para tentar de novo, remover, ou publicar sem elas.`,
            },
          );
        }
      } finally {
        fim?.();
        cancelarEnvioRef.current = null;
        envioDeFotosEmAndamentoRef.current = false;
        // Sempre volta ao normal -- é isto que garante que o botão nunca
        // fica preso por um envio que acabou (ou estourou).
        setIsUploadingImages(false);
        setImageUploadStep("idle");
        setProgressoDoEnvio(null);
      }
    },
    [formData.images.length, uploadProductImages],
  );

  const tentarFotoDeNovo = useCallback(
    async (id: string) => {
      const falha = fotosComFalha.find((f) => f.id === id);
      if (
        !falha ||
        isOffline ||
        envioDeFotosEmAndamentoRef.current ||
        ajusteEmAndamentoRef.current
      ) {
        return;
      }
      if (formData.images.length >= MAXIMO_DE_FOTOS_DO_PRODUTO) {
        // Mesma regra do envio: não some com a foto da lista sem ela caber.
        toast.error(
          `O produto já tem ${MAXIMO_DE_FOTOS_DO_PRODUTO} fotos. Remova uma foto antes de tentar de novo.`,
        );
        return;
      }
      setFotosComFalha((prev) => prev.filter((f) => f.id !== id));
      await processAndUploadImages([falha.file]);
    },
    [fotosComFalha, isOffline, formData.images.length, processAndUploadImages],
  );

  const descartarFotoComFalha = useCallback((id: string) => {
    setFotosComFalha((prev) => prev.filter((f) => f.id !== id));
  }, []);

  const handleImageUpload = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      // Lê os arquivos ANTES de esvaziar o campo, e esvazia sempre: se o campo
      // guarda a escolha, escolher o MESMO arquivo de novo (apagou a foto e
      // quer reenviar) não dispara `change` no Chrome e nada acontece.
      const input = e.currentTarget;
      const files = Array.from(input.files || []);
      input.value = "";
      if (isOffline) {
        toast.error("Não é possível enviar imagens em modo offline.");
        // Com o campo já vazio, a foto recém-tirada só existe aqui: vai para a
        // mesma lista do envio que caiu no meio.
        const guardadas: FotoComFalha[] = [];
        for (const [indice, file] of files.entries()) {
          // HEIC passa: a conversão é feita no reenvio.
          const recusa = ehHeic(file) ? null : recusaDeFoto(file);
          if (recusa) toast.error(recusa);
          else
            guardadas.push({
              id: `${Date.now()}-sem-sinal-${indice}-${file.name}`,
              file,
              motivo: "não foi enviada",
            });
        }
        setFotosComFalha((prev) => [...prev, ...guardadas]);
        return;
      }
      await processAndUploadImages(files);
    },
    [processAndUploadImages, isOffline],
  );

  // Depois de excluir ou de "Tornar principal" o botão tocado é desmontado (a
  // ação é de outra foto agora): o foco vai para a primeira ação da foto em
  // foco, em vez de cair no <body> e fazer quem usa teclado ou leitor de tela
  // perder o lugar.
  const focarNasAcoesRef = useRef(false);

  // Pela foto, não pela posição: no 2º toque rápido o cartão que está saindo
  // ainda existe na tela, e a posição dele já é de outra foto.
  const { confirmar: confirmarExclusaoDeFoto, dialogo: dialogoDeExcluirFoto } =
    useConfirmarAcao();
  const removeImage = useCallback(
    async (alvo: AlvoDaFoto & FotoDaGaleria) => {
      const quantidade =
        formData.images.filter((url) => url === alvo.url).length === 1
          ? formData.variants.filter((v) => v.imageUrl === alvo.url).length
          : 0;
      if (
        quantidade > 0 &&
        !(await confirmarExclusaoDeFoto({
          titulo: "Excluir foto?",
          texto: `Esta foto é usada em ${quantidade} ${quantidade === 1 ? "variação" : "variações"}. Ao salvar, esta foto sairá do produto e deixará de ser a foto ${quantidade === 1 ? "dessa variação" : "dessas variações"}. As outras fotos do produto, se houver, continuarão visíveis. Remover esta foto?`,
          verbo: "Excluir foto",
        }))
      ) {
        return;
      }
      focarNasAcoesRef.current = true;
      setFormData((prev) => {
        const galeria = galeriaDoFormulario(prev);
        const indice = indiceDaFoto(galeria, alvo);
        const removida = indice < 0 ? undefined : galeria.itens.at(indice);
        if (removida?.url !== alvo.url) return prev;
        const itens = galeria.itens.filter((foto) => foto.id !== alvo.id);
        return {
          ...comGaleria(prev, galeria, itens),
          variants: itens.some((foto) => foto.url === alvo.url)
            ? prev.variants
            : prev.variants.map((v) =>
                v.imageUrl === alvo.url ? { ...v, imageUrl: undefined } : v,
              ),
        };
      });
    },
    [formData.images, formData.variants, confirmarExclusaoDeFoto],
  );

  // `images[0]` é a foto do cartão da vitrine (e vira `imagem_url` ao salvar),
  // então "principal" é só "primeira do array". A foto sai do lugar e vai para
  // o começo; as outras mantêm a ordem entre si. Nada é reenviado: as URLs são
  // as mesmas, só a ordem muda.
  //
  // A foto EM FOCO é guardada pelo ID local da miniatura, não pela URL nem
  // pela posição: "Tornar principal" move a foto para o começo e ela continua em
  // foco sozinha. Se a foto em foco sai da lista (excluída), o foco fica na
  // mesma posição — a seguinte, ou a anterior quando era a última.
  const fotoEmFocoRef = useRef<HTMLDivElement>(null);
  const faixaDeFotosRef = useRef<HTMLDivElement>(null);
  const travaDasAcoesAteRef = useRef(0);
  // Chamada no começo de cada ação da foto em foco: `false` = ainda travada
  // pelo toque anterior, ignore. `travar` liga a trava (ações que mudam a
  // lista de fotos).
  const acaoDeFotoLiberada = (travar: boolean) => {
    const agora = Date.now();
    if (agora < travaDasAcoesAteRef.current) return false;
    if (travar)
      travaDasAcoesAteRef.current = agora + TRAVA_DAS_ACOES_DE_FOTO_MS;
    return true;
  };
  const [fotoEmFoco, setFotoEmFoco] = useState<AlvoDaFoto | null>(null);
  const indiceAnteriorDoFocoRef = useRef(0);
  const achadoDoFoco = fotoEmFoco ? indiceDaFoto(galeriaAtual, fotoEmFoco) : 0;
  const indiceEmFoco =
    formData.images.length === 0
      ? 0
      : achadoDoFoco >= 0
        ? achadoDoFoco
        : Math.min(indiceAnteriorDoFocoRef.current, formData.images.length - 1);
  useEffect(() => {
    indiceAnteriorDoFocoRef.current = indiceEmFoco;
    if (formData.images.length === 0) {
      if (fotoEmFoco !== null) setFotoEmFoco(null);
    } else if (achadoDoFoco < 0) {
      const foto = galeriaAtual.itens.at(indiceEmFoco);
      if (foto) setFotoEmFoco({ id: foto.id, lote: galeriaAtual.lote });
    }
  }, [
    indiceEmFoco,
    achadoDoFoco,
    formData.images.length,
    fotoEmFoco,
    galeriaAtual,
  ]);

  // A faixa de miniaturas só rola de lado quando as fotos não cabem: a frase
  // "Deslize para o lado" só aparece nesse caso (antes aparecia com 3 fotos,
  // mesmo quando todas cabiam).
  const [faixaRola, setFaixaRola] = useState(false);
  useEffect(() => {
    const faixa = faixaDeFotosRef.current;
    if (!faixa || formData.images.length === 0) {
      setFaixaRola(false);
      return;
    }
    const medir = () => setFaixaRola(faixa.scrollWidth > faixa.clientWidth + 1);
    medir();
    if (typeof ResizeObserver === "undefined") return;
    const observador = new ResizeObserver(medir);
    observador.observe(faixa);
    return () => observador.disconnect();
  }, [formData.images.length, isUploadingImages]);

  const tornarPrincipal = (index: number, alvo: AlvoDaFoto) => {
    if (index <= 0) return;
    focarNasAcoesRef.current = true;
    setFormData((prev) => {
      const galeria = galeriaDoFormulario(prev);
      const indice = indiceDaFoto(galeria, alvo);
      if (indice <= 0) return prev;
      const [escolhida] = galeria.itens.slice(indice, indice + 1);
      return comGaleria(prev, galeria, [
        escolhida,
        ...galeria.itens.filter((foto) => foto.id !== alvo.id),
      ]);
    });
    toast.success(`Foto ${index + 1} agora é a principal.`);
  };
  useEffect(() => {
    // Roda quando a lista muda (`formData.images`); só age se foi "Excluir" ou
    // "Tornar principal" quem mudou.
    if (!focarNasAcoesRef.current) return;
    focarNasAcoesRef.current = false;
    fotoEmFocoRef.current
      ?.querySelector<HTMLElement>(".produto-foto-foco-acoes button")
      ?.focus();
  }, [formData.images]);

  const atualizarParDeAtributo = (
    indice: number,
    campo: "name" | "value",
    valor: string,
  ) => {
    setVariantFormData((p) => ({
      ...p,
      pares: p.pares.map((par, i) =>
        i === indice ? { ...par, [campo]: valor } : par,
      ),
    }));
  };

  const somarEstoqueDaVariacao = (passo: 1 | -1) => {
    // Leia o texto visível antes do blur: o valor do formulário pode ainda
    // não ter recebido a digitação (o botão não tira o foco no iPhone).
    const campo = document.querySelector<HTMLInputElement>("#variant-stock");
    const texto = campo?.value ?? variantFormData.stockIncrement;
    campo?.blur();
    const erroDoEstoque = erroDoEstoqueDaVariacao(
      texto,
      editingVariant !== null,
    );
    if (erroDoEstoque) {
      toast.error(erroDoEstoque);
      return;
    }
    const atual = Number(texto.trim());
    if (passo === 1 && atual === ESTOQUE_MAXIMO_DA_VARIACAO) {
      toast.error(MENSAGEM_ESTOQUE_MAXIMO_DA_VARIACAO);
      return;
    }
    setVariantFormData((p) => ({
      ...p,
      stockIncrement: String(Math.max(0, atual + passo)),
      [ESTOQUE_HERDADO]: false,
    }));
  };

  // O teto do app vale para quantidades novas ou alteradas. Editar outro
  // campo não precisa reduzir o saldo que já veio do banco.
  const estoqueAcimaDoTetoJaGravado = (id: string, estoque: number) =>
    estoque > ESTOQUE_MAXIMO_DA_VARIACAO &&
    Number.isSafeInteger(estoque) &&
    !id.startsWith("temp-") &&
    Object.is(
      estoque,
      initialData.variants.find((inicial) => inicial.id === id)?.stockIncrement,
    );

  const handleVariantSubmit = () => {
    if (salvandoVariacaoRef.current || aguardandoDescargaDaVariacaoRef.current)
      return;
    if (descarregarRascunhosDaVariacao()) {
      aguardandoDescargaDaVariacaoRef.current = true;
      setAcaoDaVariacaoAposDescarga("validando");
      return;
    }
    const erroDosPares = validarAtributos(variantFormData.pares);
    if (erroDosPares) {
      toast.error(erroDosPares);
      return;
    }

    // A combinação inteira vira UMA linha: "Cor"+"Branca" com "Tamanho"+"PP"
    // grava name="Cor / Tamanho", value="Branca / PP", com o estoque deste
    // formulário — a branca PP tem o estoque DELA. Um par só sai cru, igual
    // ao caso simples de hoje. Ver `variante-composta.ts`.
    // Produto que já grava "Cor / Tamanho": montar Tamanho e depois Cor grava
    // na ordem antiga (a trava abaixo compara o nome inteiro e NÃO muda).
    const gruposDasOutras = gruposDeVariacao(
      formData.variants.filter((v) => v.id !== editingVariant?.id),
    );
    const { name: nomeComposto, value: valorComposto } = juntarAtributos(
      alinharPelaOrdemGravada(
        variantFormData.pares,
        gruposDasOutras.length === 1 ? gruposDasOutras[0] : undefined,
      ),
    );

    // Um grupo por produto. Com dois, o estoque passa a ser somado em dobro, o
    // carrinho funde combinacoes diferentes numa linha so e o pedido guarda
    // metade da escolha -- quem compra um P e um M recebe dois P. O porque
    // inteiro, medido, esta em `src/utils/um-grupo-de-variacao.ts`. A variante
    // composta respeita a trava de casa: todas as linhas compostas do produto
    // compartilham o mesmo `name`, logo um grupo so.
    const trava = travaDeUmGrupoSo(
      formData.variants,
      editingVariant?.id ?? null,
      nomeComposto,
    );
    if (trava.bloqueia) {
      toast.error(`Este produto já usa "${trava.grupoEmUso}"`, {
        description: trava.grupoEmUso.includes(SEPARADOR_DE_ATRIBUTOS)
          ? `Cada produto aceita um conjunto de atributos só. Para criar outra opção, use os mesmos atributos das que já existem (${trava.grupoEmUso}).`
          : explicacaoDeOutroTipoDeVariacao(
              trava.grupoEmUso,
              algumaVariacaoJaSalva,
            ),
        duration: 10000,
      });
      return;
    }

    // A mesma combinação não entra duas vezes (o estoque da peça dobraria na
    // lista): mesma chave que a grade usa. Trocar a própria variação sem mudar
    // a combinação nunca é repetição — nem num produto que já veio repetido.
    const identidadeNova = { name: nomeComposto, value: valorComposto };
    const combinacaoMudou =
      !editingVariant ||
      chaveDaIdentidade(editingVariant) !== chaveDaIdentidade(identidadeNova);
    // O nome do tipo antigo, para achar as outras opções do grupo quando a
    // edição o renomeia por inteiro (ver `renomeiaGrupoInteiro`).
    const chaveDoGrupoAntigo = editingVariant
      ? chaveDoGrupo(editingVariant.name)
      : "";
    // As irmãs são conferidas COMO FICAM: renomear o tipo e o valor juntos
    // (Cor/P -> Cores/Pequeno) leva o tipo novo às irmãs, e a que já tinha
    // "Pequeno" viraria gêmea da editada.
    const comoFicaria = (v: { name: string; value: string }) =>
      trava.renomeiaGrupoInteiro && chaveDoGrupo(v.name) === chaveDoGrupoAntigo
        ? { name: nomeComposto, value: v.value }
        : v;
    const iguais = combinacaoMudou
      ? formData.variants.filter(
          (v) =>
            v.id !== editingVariant?.id &&
            chaveDaIdentidade(comoFicaria(v)) ===
              chaveDaIdentidade(identidadeNova),
        )
      : [];
    // A igual está DESLIGADA (ex.: o "M" vendido que uma troca de valor
    // guardou para os pedidos antigos, e ela quer voltar o "GG" para "M"). Uma
    // segunda opção igual continua sem entrar: religada depois, seriam duas à
    // venda. O caminho é religar a que existe — a mesma linha, com os pedidos
    // dela. O "ligada" vai explícito (o toque pode vir depois de outra mudança).
    const [guardada] = iguais;
    if (iguais.length === 1 && !guardada.active) {
      const abertura = aberturaDaVariacaoRef.current;
      toast.error(
        `O "${guardada.value}" está guardado desligado nesta lista.`,
        {
          description:
            editingVariant && !editingVariant.id.startsWith("temp-")
              ? `Toque em Religar para vender o "${guardada.value}" de novo. Se não quiser mais o "${editingVariant.value}", exclua ele depois.`
              : `Toque em Religar para vender o "${guardada.value}" de novo.`,
          duration: 10000,
          action: {
            label: "Religar",
            onClick: () => {
              setFormData((prev) =>
                formComVariacoes(
                  prev,
                  prev.variants.map((x) =>
                    x.id === guardada.id ? { ...x, active: true } : x,
                  ),
                ),
              );
              if (aberturaDaVariacaoRef.current === abertura) {
                cancelarVariacao();
              }
            },
          },
        },
      );
      return;
    }
    if (iguais.length > 0) {
      toast.error("Essa combinação já existe.", {
        description: "Mude o valor, ou edite a variação que já está na lista.",
      });
      return;
    }

    if (variantCodigoBarrasError) {
      toast.error(variantCodigoBarrasError);
      return;
    }

    const cleanNumberString = (val: string) => {
      if (!val) return "";
      let clean = val.replace(",", ".").replace(/[^\d.-]/g, "");
      const parts = clean.split(".");
      if (parts.length > 2) {
        clean = `${parts[0]}.${parts.slice(1).join("")}`;
      }
      return clean;
    };

    if (Number.isNaN(Number(variantFormData.priceOverride))) {
      toast.error("Use um preço válido para a variação, como 12,50.");
      return;
    }
    const sanitizedVarPrice = cleanNumberString(variantFormData.priceOverride);
    // O sinal de menos era arrancado em silêncio ("-5" virava 5, e o estoque
    // aparecia a mais). Estoque é número inteiro, zero ou mais: o que não for
    // isso avisa e não cria a variação.
    const textoDoEstoque = variantFormData.stockIncrement.trim();
    const erroDoEstoque = erroDoEstoqueDaVariacao(
      textoDoEstoque,
      editingVariant !== null,
    );
    if (
      erroDoEstoque &&
      !(
        erroDoEstoque === MENSAGEM_ESTOQUE_MAXIMO_DA_VARIACAO &&
        editingVariant &&
        estoqueAcimaDoTetoJaGravado(editingVariant.id, Number(textoDoEstoque))
      )
    ) {
      toast.error(erroDoEstoque);
      return;
    }
    const sanitizedVarStock = textoDoEstoque;

    // Zero não é preço próprio (a máscara de moeda nunca esvazia: o campo
    // apagado chega como "0.00" e a loja cobraria R$ 0,00). Só a variação que
    // já estava salva com zero mantém o zero. Ver `preco-da-variacao.ts`.
    const parsedPriceOverride = precoProprioDaVariacao(
      sanitizedVarPrice,
      editingVariant?.priceOverride === 0,
    );
    // Teto de preço; a variação antiga acima dele, reaberta sem mexer no preço,
    // segue valendo. O que ela digitou fica no campo.
    if (
      acimaDoTetoDePreco(parsedPriceOverride) &&
      parsedPriceOverride !== editingVariant?.priceOverride
    ) {
      toast.error(mensagemDePrecoAcimaDoTeto("O preço desta variação"));
      return;
    }
    const sanitizedVarSku = variantFormData.sku
      ? variantFormData.sku.trim().toUpperCase().replace(/\s+/g, "-")
      : undefined;
    const sanitizedVarCodigoBarras = variantFormData.codigoBarras
      ? normalizarCodigoBarras(variantFormData.codigoBarras)
      : undefined;

    // O SKU da variação é único na loja inteira (product_variants_sku_key):
    // dois iguais NESTE produto são recusados pelo banco na hora de gravar,
    // sem dizer qual. Ao criar variação nova, recusa na hora antes de entrar
    // na lista. Ao EDITAR uma variação existente, permite o estado temporário
    // para possibilitar inverter SKU entre variações (ex.: P ↔ M); o botão de
    // salvar do produto fica bloqueado (`variacaoComSkuDuplicado`) até a outra
    // variação soltar o código.
    if (sanitizedVarSku && !editingVariant) {
      const dona = formData.variants.find(
        (v) =>
          !!v.sku &&
          v.sku.trim().toUpperCase().replace(/\s+/g, "-") === sanitizedVarSku,
      );
      if (dona) {
        toast.error(
          `O código interno "${sanitizedVarSku}" já está em outra variação deste produto (${dona.name}: ${dona.value}).`,
          {
            description:
              "Cada variação precisa de um código interno diferente — ou deixe o código interno em branco.",
            duration: 8000,
          },
        );
        return;
      }
    }

    // O mesmo código de barras em duas variações: ao criar variação nova,
    // recusa na hora com o nome de quem já tem o código. Ao EDITAR uma
    // variação existente, permite o estado temporário para possibilitar
    // inverter códigos entre variações (ex.: P ↔ M); o botão de salvar do
    // produto fica bloqueado (`variacaoComCodigoBarrasDuplicado`) até resolver.
    if (sanitizedVarCodigoBarras && !editingVariant) {
      const donaDoCodigo = formData.variants.find(
        (v) =>
          !!v.codigoBarras &&
          normalizarCodigoBarras(v.codigoBarras) === sanitizedVarCodigoBarras,
      );
      if (donaDoCodigo) {
        toast.error(
          `O código de barras "${sanitizedVarCodigoBarras}" já está em outra variação deste produto (${donaDoCodigo.name}: ${donaDoCodigo.value}).`,
          {
            description:
              "Cada variação precisa de um código de barras diferente — ou deixe o campo em branco.",
            duration: 8000,
          },
        );
        return;
      }
    }

    const vData = {
      productId: productId || "",
      name: nomeComposto,
      value: valorComposto,
      sku: sanitizedVarSku || undefined,
      codigoBarras: sanitizedVarCodigoBarras || undefined,
      stockIncrement: Number.parseInt(sanitizedVarStock) || 0,
      [ESTOQUE_HERDADO]: estoqueFoiHerdado(variantFormData),
      priceOverride: parsedPriceOverride,
      active: variantFormData.active,
      imageUrl: variantFormData.imageUrl || undefined,
    };

    const outrasDoGrupo = trava.renomeiaGrupoInteiro
      ? formData.variants.filter(
          (v) =>
            v.id !== editingVariant?.id &&
            chaveDoGrupo(v.name) === chaveDoGrupoAntigo,
        )
      : [];

    const gravarVariacao = () => {
      if (salvandoVariacaoRef.current) return;
      salvandoVariacaoRef.current = true;
      // A lista passa por `formComVariacoes`: desligar a última variação ligada
      // zera o estoque do produto (uma vez), em vez de deixar a soma velha no
      // campo que acaba de destravar. Ver `estoque-das-variacoes.ts`.
      if (editingVariant) {
        setFormData((prev) =>
          formComVariacoes(
            prev,
            prev.variants.map((v) => {
              if (v.id === editingVariant.id) return { ...v, ...vData };
              // Renomear o tipo único vale para todas as opções, as desligadas
              // também: só o `name` muda; o valor (P, M) e o estoque ficam.
              if (
                trava.renomeiaGrupoInteiro &&
                chaveDoGrupo(v.name) === chaveDoGrupoAntigo
              ) {
                return { ...v, name: nomeComposto };
              }
              return v;
            }),
          ),
        );
      } else {
        setFormData((prev) =>
          prev.variants.some(
            (v) => chaveDaIdentidade(v) === chaveDaIdentidade(identidadeNova),
          )
            ? prev
            : formComVariacoes(prev, [
                ...prev.variants,
                {
                  ...vData,
                  id: `temp-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
                } as any,
              ]),
        );
      }

      setShowVariantForm(false);
      setEditingVariant(null);
      setVariantFormData({
        pares: [parNovo()],
        sku: "",
        codigoBarras: "",
        stockIncrement: "0",
        priceOverride: "",
        active: true,
        imageUrl: "",
      });
    };

    // Variação já gravada que troca de nome ou de valor, ou renomeia o tipo de
    // todas: pede o "sim" antes. Variação criada agora (id `temp-`) não está em
    // pedido nenhum e troca sem aviso.
    const jaGravada = (v: { id: string }) => !v.id.startsWith("temp-");
    const trocouNomeOuValor =
      !!editingVariant &&
      (editingVariant.name.trim() !== nomeComposto.trim() ||
        editingVariant.value.trim() !== valorComposto.trim());
    const emPedidos =
      (!!editingVariant && jaGravada(editingVariant) && trocouNomeOuValor) ||
      outrasDoGrupo.some(jaGravada);
    if (trava.renomeiaGrupoInteiro || emPedidos) {
      setRenomearPendente({
        aplicar: gravarVariacao,
        nomeDoTipo: nomeComposto,
        todasAsOpcoes: trava.renomeiaGrupoInteiro,
        emPedidos,
      });
      return;
    }
    gravarVariacao();
  };

  const handleVariantSubmitRef = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    handleVariantSubmitRef.current = handleVariantSubmit;
  });
  useEffect(() => {
    if (!showVariantForm) {
      aguardandoDescargaDaVariacaoRef.current = false;
      if (acaoDaVariacaoAposDescarga !== null) {
        setAcaoDaVariacaoAposDescarga(null);
      }
      return;
    }
    if (acaoDaVariacaoAposDescarga === "validando") {
      setAcaoDaVariacaoAposDescarga("salvar");
      return;
    }
    if (acaoDaVariacaoAposDescarga === "salvar") {
      aguardandoDescargaDaVariacaoRef.current = false;
      setAcaoDaVariacaoAposDescarga(null);
      handleVariantSubmitRef.current();
    }
  }, [acaoDaVariacaoAposDescarga, showVariantForm]);

  const handleDeleteVariant = useCallback((vId: string) => {
    setVariantToDelete(vId);
  }, []);

  const handleEditVariant = useCallback((v: VariacaoDoFormulario) => {
    salvandoVariacaoRef.current = false;
    // Ressalva da revisão da C5.2: erros/avisos de código de barras da
    // edição ANTERIOR não podem atravessar para esta — se o código não
    // mudar entre uma abertura e outra, o efeito que valida não dispara e
    // o erro velho ficaria preso no modal.
    setVariantCodigoBarrasError("");
    setVariantCodigoBarrasAvisoRede("");
    setEditingVariant(v);
    setVariantFormData({
      // Reabre a linha em pares ("Cor / Tamanho"+"Branca / PP" volta a ser
      // Cor/Branca e Tamanho/PP); linha que não desmonta limpo abre como um
      // par com o texto bruto — e round-tripa idêntico. Ver
      // `dividirEmAtributos` em `variante-composta.ts`.
      pares: comChaveDeRender(dividirEmAtributos(v.name, v.value)),
      sku: v.sku || "",
      codigoBarras: v.codigoBarras || "",
      stockIncrement: Number.isFinite(v.stockIncrement)
        ? v.stockIncrement.toString()
        : "",
      [ESTOQUE_HERDADO]: estoqueFoiHerdado(v),
      priceOverride: v.priceOverride?.toString() || "",
      active: v.active,
      imageUrl: v.imageUrl || "",
    });
    setShowVariantForm(true);
  }, []);

  // O Preço de Venda como texto: um rascunho restaurado pode trazer o preço
  // como número (rascunho de produto copiado do banco), e `.trim()` em número
  // derrubava a tela inteira na restauração.
  const precoDoProdutoTexto = String(formData.price ?? "");

  // Aviso sob o Preço de Venda (sócio, 28/11/2026): ao mudar o preço de um
  // produto já gravado, as variações com preço próprio IGUAL ao preço antigo
  // continuariam cobrando o antigo. Só na edição: produto novo não tem preço
  // salvo (mesma regra de `precoDeVendaSalvo`).
  const avisoDoPrecoDasVariacoes = variacoesQueNaoSeguemOPreco(
    productId ? String(initialData.price ?? "") : "",
    precoDoProdutoTexto,
    formData.variants,
  );
  const centavosDoPrecoDigitado = Math.round(
    (Number.parseFloat(precoDoProdutoTexto) || 0) * 100,
  );
  // Depois do botão as presas saem do aviso (já seguem o produto) e ele pode
  // até sumir; o "Pronto" fica enquanto o preço digitado for o do clique e
  // ainda não estiver gravado (depois de salvar, salvo = digitado).
  const presasJaSeguem =
    !!productId &&
    presasSeguemDesde === centavosDoPrecoDigitado &&
    centavosDoPrecoDigitado !==
      Math.round(
        (Number.parseFloat(String(initialData.price ?? "")) || 0) * 100,
      ) &&
    (avisoDoPrecoDasVariacoes?.presas.length ?? 0) === 0;
  // Tira o preço próprio só no formulário; vale quando a lojista salvar.
  // `semPrecoProprio` grava `null` (nunca `undefined`, ver o util).
  const seguirOPrecoDoProduto = () => {
    if (!avisoDoPrecoDasVariacoes) return;
    const ids = new Set(avisoDoPrecoDasVariacoes.presas.map((v) => v.id));
    if (ids.size === 0) return;
    setFormData((prev) => ({
      ...prev,
      variants: prev.variants.map((v) =>
        ids.has(v.id) ? semPrecoProprio(v) : v,
      ),
    }));
    setPresasSeguemDesde(centavosDoPrecoDigitado);
  };

  /**
   * Grade: as linhas que o modal entregou entram na lista como variantes
   * comuns com id `temp-` — o MESMO caminho da variante unitária. A gravação
   * em lote é o `upsertVariants` de sempre, no salvar do produto; nada de
   * caminho novo de persistência. A trava de um grupo é conferida AQUI de
   * novo (o modal já bloqueou no "Gerar") porque o estado do formulário é
   * dono deste lado da parede.
   */
  const handleEfetivarGrade = (
    linhas: LinhaProntaDaGrade[],
    precoDaGrade?: number,
  ): boolean => {
    if (linhas.length === 0) return false;

    if (
      acimaDoTetoDePreco(precoDaGrade) ||
      linhas.some((linha) => acimaDoTetoDePreco(linha.priceOverride))
    ) {
      toast.error(mensagemDePrecoAcimaDoTeto("O preço de uma variação"));
      return false;
    }

    const trava = travaDeUmGrupoSo(formData.variants, null, linhas[0].name);
    if (trava.bloqueia) {
      toast.error(`Este produto já usa "${trava.grupoEmUso}"`, {
        description:
          "Cada produto aceita um tipo de variação só. A grade precisa usar " +
          "o atributo que o produto já tem.",
        duration: 10000,
      });
      return false;
    }

    // Defesa em profundidade contra o mesmo lote entregue duas vezes: só
    // entra a combinação que a lista, NO MOMENTO de gravar o estado, ainda
    // não tem (comparada pela chave da grade, não pelo texto).
    //
    // O Preço de Venda que a grade deu ao produto entra NA MESMA atualização das
    // linhas (as iguais a ele já vêm em Auto) e só se o campo ainda estiver
    // vazio: o lote entregue de novo, ou um preço digitado no meio, nunca é
    // sobrescrito. A trava de cima já recusou antes de chegar aqui, então
    // recusa não deixa preço pela metade.
    const aplicaPrecoDaGrade =
      precoDaGrade !== undefined && precoDoProdutoTexto.trim() === "";
    setFormData((prev) => {
      const jaTem = new Set(prev.variants.map((v) => chaveDaIdentidade(v)));
      const novas = linhas.filter(
        (linha) => !jaTem.has(chaveDaIdentidade(linha)),
      );
      const comVariacoes = formComVariacoes(prev, [
        ...prev.variants,
        ...novas.map(
          (linha) =>
            ({
              ...linha,
              id: `temp-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
              [ESTOQUE_HERDADO]: false,
            }) as any,
        ),
      ]);
      return aplicaPrecoDaGrade &&
        precoDaGrade !== undefined &&
        String(prev.price ?? "").trim() === ""
        ? { ...comVariacoes, price: precoDaGrade.toFixed(2) }
        : comVariacoes;
    });
    if (aplicaPrecoDaGrade) setPrecoVeioDaGrade(true);
    setShowGradeForm(false);
    // A grade não tem como dividir o estoque que o produto já tinha entre as
    // linhas: com variação ligada o estoque do produto vira a soma delas. Não
    // bloqueia — só diz o número antes que ele suma sem aviso.
    // Só quando alguma linha entra de fato (lote repetido não muda o estoque).
    const jaNaLista = new Set(
      formData.variants.map((v) => chaveDaIdentidade(v)),
    );
    const estoqueQueAGradeSubstitui = linhas.some(
      (linha) => !jaNaLista.has(chaveDaIdentidade(linha)),
    )
      ? estoqueQueAPrimeiraVariacaoHerda(formData)
      : 0;
    if (estoqueQueAGradeSubstitui > 0) {
      toast.warning(
        `Este produto tinha ${estoqueQueAGradeSubstitui} un; agora o estoque é a soma das variações — informe a quantidade de cada uma.`,
        { duration: 10000 },
      );
    }
    toast.success(
      linhas.length === 1
        ? "Variação da grade criada — ela entra na loja quando o produto for salvo."
        : `${linhas.length} variações da grade criadas — elas entram na loja quando o produto for salvo.`,
    );
    return true;
  };

  // Desligar/religar na própria linha: a variação segue existindo (SKU,
  // estoque e cadastro guardados) mas some da loja enquanto estiver desligada.
  // O aviso só vem ao DESLIGAR, e diz o que acontece com quem compra. A lista
  // passa por `formComVariacoes`: desligar a última ligada zera o estoque do
  // produto (ver `estoque-das-variacoes.ts`). Nada vai para `deletedVariantIds`.
  const handleToggleVariantActive = useCallback((v: ProductVariant) => {
    setFormData((prev) =>
      formComVariacoes(
        prev,
        prev.variants.map((x) =>
          x.id === v.id ? { ...x, active: !x.active } : x,
        ),
      ),
    );
    if (v.active) {
      toast.info(
        `${v.name}: ${v.value} desligada. Ela deixa de aparecer na loja depois que você salvar o produto e volta quando você religar.`,
      );
    }
  }, []);

  const confirmDeleteVariant = () => {
    if (!variantToDelete) return;
    if (!variantToDelete.startsWith("temp-")) {
      setDeletedVariantIds((prev) => [...prev, variantToDelete]);
    }
    setFormData((prev) =>
      formComVariacoes(
        prev,
        prev.variants.filter((v) => v.id !== variantToDelete),
      ),
    );
    setVariantToDelete(null);
  };

  // Nome e descrição só com espaços valem como vazios: a gravação apara o texto
  // e o produto sairia sem descrição (campo obrigatório) com a tela dizendo
  // "tudo pronto". O botão, a frase do que falta e o contador usam ESTA cópia.
  const camposObrigatorios = {
    ...formData,
    name: nomeTemConteudoVisivel(formData.name) ? formData.name.trim() : "",
    description: formData.description.trim(),
  };

  // Primeiro campo com erro que BLOQUEIA o salvar, na ordem em que a tela os
  // mostra (básico, com a promoção logo abaixo de preço e estoque; depois
  // "Custo e lucro", depois "Códigos e câmera"). O AVISO de
  // custo maior que o preço não entra: não bloqueia. Mesma lista do `isValid`.
  // Promoção ligada e o "De:" vazio: o salvar gravaria o produto SEM promoção
  // (preço original nulo) e diria "Salvo". Bloqueia e diz o que fazer.
  const promocaoSemPrecoOriginal =
    isPromoActive && String(formData.originalPrice ?? "").trim() === "";

  const idDoPrimeiroCampoComErro = (): string | null => {
    if (priceError) return "product-sale-price";
    if (stockError) return "product-stock";
    if (originalPriceError || promocaoSemPrecoOriginal)
      return "product-original-price";
    if (costError && !costError.startsWith("Aviso"))
      return "product-cost-price";
    if (pesoError) return "product-weight";
    if (larguraError) return "product-width";
    if (alturaError) return "product-height";
    if (comprimentoError) return "product-length";
    if (skuError) return "product-sku";
    if (codigoBarrasError) return "product-codigo-barras";
    if (estoqueMinimoError) return "product-estoque-minimo";
    return null;
  };

  // Para onde a frase "falta preencher" e o Publicar cinza levam: o primeiro
  // obrigatório vazio, na ordem da tela; sem vazio, o primeiro com erro.
  const idDoCampoDoBloqueio = (): string | null =>
    camposQueFaltam(camposObrigatorios)[0]?.id ?? idDoPrimeiroCampoComErro();

  // Mostra o campo e põe o foco nele. Se está dentro de uma SecaoRecolhivel
  // que a lojista FECHOU com o erro lá dentro, o `temErro` dela já era
  // verdadeiro (não muda, então não reabre sozinha): a gente aperta o
  // cabeçalho dela, o mesmo gesto da lojista. Nada desmonta. O foco vai depois
  // do commit (`requestAnimationFrame`), quando a seção já saiu do `hidden`.
  const mostrarEFocarCampo = (id: string) => {
    const painel = document
      .getElementById(id)
      ?.closest<HTMLElement>("[hidden]");
    if (painel?.id) {
      for (const cabecalho of document.querySelectorAll<HTMLButtonElement>(
        "button[aria-controls]",
      )) {
        if (cabecalho.getAttribute("aria-controls") === painel.id) {
          cabecalho.click();
        }
      }
    }
    requestAnimationFrame(() => {
      const campo = document.getElementById(id);
      campo?.focus();
      // O cabeçalho agora prende: centralizar impede que ele cubra o erro.
      campo?.scrollIntoView?.({ block: "center" });
    });
  };

  // O preço (em texto) que ela já confirmou como "abaixo de R$ 1,00, é isso
  // mesmo": o salvar seguinte, com o mesmo preço, não pergunta de novo.
  const precoBaixoConfirmadoRef = useRef<string | null>(null);
  const { confirmar: confirmarPrecoBaixo, dialogo: dialogoDePrecoBaixo } =
    useConfirmarAcao();
  // "Corrigir": o foco vai ao preço só DEPOIS de a janela terminar de sair
  // (~200 ms). Ao fechar, a janela devolve o foco ao botão que a abriu, e um
  // foco dado antes disso se perderia.
  const focoDoPrecoTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  useEffect(() => () => clearTimeout(focoDoPrecoTimerRef.current), []);

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    // #98 (ADMIN-060): showSuccess também bloqueia reentrada. Entre o
    // sucesso e a navegação (1,5s) `isSubmitting` já voltou a false mas o
    // botão ainda mostra "Salvo" — sem checar showSuccess aqui, um segundo
    // clique nessa janela reentrava e criava um produto duplicado.
    if (
      salvandoProdutoRef.current ||
      aguardandoDescargaDoFormRef.current ||
      isSubmitting ||
      isImageUploading ||
      envioDeFotosEmAndamentoRef.current ||
      showSuccess ||
      precisaRecarregar
    )
      return;
    if (conflitoDePrecosComGrade) {
      if (!conflitoDePrecosComGrade.travarBotao) {
        toast.error(
          "Confira o preço atual acima e toque em Confirmar preço digitado antes de salvar.",
        );
      }
      return;
    }
    if (isOffline) {
      toast.error("Não é possível salvar alterações em modo offline.");
      return;
    }
    if (descarregarRascunhosDoForm()) {
      aguardandoDescargaDoFormRef.current = true;
      setAcaoDoFormAposDescarga("validando");
      return;
    }
    if (!camposObrigatorios.name) {
      toast.error("Escreva o nome do produto.");
      mostrarEFocarCampo("product-name");
      return;
    }
    // Produto criado, variações ainda só no rascunho: salvar agora não grava
    // nada e apagaria o rascunho com a grade.
    if (variacoesPendentes) {
      toast.error(
        "As variações ainda não foram salvas. Restaure o rascunho para tentar de novo.",
        {
          duration: 10000,
          action: {
            label: "Restaurar",
            onClick: () => restaurarPendenteRef.current?.(),
          },
        },
      );
      return;
    }
    // Variação desligada não conta no total, mas seu estoque também é gravado.
    const variacaoComEstoqueInvalido = formData.variants.find(
      (v) =>
        !estoqueDaVariacaoValido(v.stockIncrement) &&
        !estoqueAcimaDoTetoJaGravado(v.id, v.stockIncrement),
    );
    if (variacaoComEstoqueInvalido) {
      const rotulo = rotuloDaVariacao(
        variacaoComEstoqueInvalido.name,
        variacaoComEstoqueInvalido.value,
      );
      toast.error(
        `Preencha o estoque da variação ${rotulo} com um número inteiro de 0 a ${ESTOQUE_MAXIMO_DA_VARIACAO_EM_TEXTO}.`,
      );
      return;
    }
    // Rede de segurança: com erro bloqueante num campo não grava e leva até ele
    // (abre a seção recolhida, se for o caso). Pela tela este ponto não é
    // alcançável — o botão de salvar fica desligado nesse estado e o <form>
    // não tem botão de envio; quem leva a lojista ao campo é o motivo do
    // bloqueio, que vira botão (acima). Vale para um submit sintético.
    const campoComErro = idDoPrimeiroCampoComErro();
    if (campoComErro) {
      mostrarEFocarCampo(campoComErro);
      return;
    }
    if (variacaoComCodigoBarrasDuplicado) {
      toast.error(MSG_VARIACOES_CODIGO_BARRAS_DUPLICADO);
      return;
    }
    if (variacaoComSkuDuplicado) {
      toast.error(MSG_VARIACOES_SKU_DUPLICADO);
      return;
    }
    // A categoria escolhida pode ter sido renomeada ou apagada em OUTRO aparelho
    // depois de a lojista escolhê-la: a lista da tela já se atualizou, o campo
    // não. Gravar o nome velho deixaria o produto fora de todos os filtros da
    // vitrine, sem aviso. Só confere quando a categoria vai no salvar (produto
    // novo, ou categoria trocada nesta tela: na edição sem mexer nela o campo
    // nem é enviado) e quando a lista já chegou (vazia/carregando = não afirma).
    const categoriaVaiNoSalvar =
      !productId ||
      salvarAnteriorGravouProdutoRef.current ||
      !mesmaCategoria(formData.category, initialData.category ?? "");
    if (
      categoriaVaiNoSalvar &&
      formData.category !== "" &&
      !carregandoCategorias &&
      dbCategories.length > 0 &&
      !categoriaExisteNaLista(formData.category, dbCategories)
    ) {
      toast.error(
        `A categoria “${formData.category}” foi alterada em outro aparelho. Escolha a categoria de novo.`,
      );
      setFormData((prev) => ({ ...prev, category: "" }));
      mostrarEFocarCampo("product-category");
      return;
    }
    // Rede do teto de preço das variações (rascunho antigo restaurado): o
    // banco não limita o preço próprio, e o pedido estouraria na hora de pagar.
    const precoDeAbertura = new Map(
      initialData.variants.map((v) => [v.id, v.priceOverride]),
    );
    if (
      formData.variants.some(
        (v) =>
          acimaDoTetoDePreco(v.priceOverride) &&
          precoDeAbertura.get(v.id) !== v.priceOverride,
      )
    ) {
      toast.error(mensagemDePrecoAcimaDoTeto("O preço de uma variação"));
      return;
    }
    // Protege a edição se a sessão acabar durante a conferência. Não antecipa
    // no cadastro: se ele confirmar depois da saída, o rascunho permitiria
    // publicar o mesmo produto de novo.
    if (productId) gravarRascunhoPendenteRef.current?.();
    salvandoProdutoRef.current = true;
    setIsSubmitting(true);
    let salvouComSucesso = false;
    try {
      // Quem tocou em Salvar. Depois de qualquer espera (a conferência dos
      // códigos abaixo), só se grava se a conta viva ainda é esta.
      const contaQueComecouOSalvar = idDaContaViva();

      // O campo de preço é uma máscara de centavos: "59" vira R$ 0,59. Produto
      // NOVO com venda abaixo de R$ 1,00 pergunta antes de gravar (a edição de um
      // produto salvo não: ali o preço já estava assim). Confirmar vale para este
      // preço; trocar o preço volta a perguntar. `isSubmitting` segue ligado
      // enquanto a pergunta está aberta: um segundo toque cai na guarda do topo.
      const precoDeVenda = Number.parseFloat(formData.price);
      if (
        !productId &&
        precoDeVenda > 0 &&
        precoDeVenda < 1 &&
        precoBaixoConfirmadoRef.current !== formData.price
      ) {
        const mantem = await confirmarPrecoBaixo({
          titulo: "O preço está certo?",
          texto: `O preço está ${reaisComEspacoComum(precoDeVenda)}. Era isso mesmo? Se queria ${reaisComEspacoComum(Math.round(precoDeVenda * 100))}, digite ${Math.round(precoDeVenda * 100) * 100}.`,
          verbo: "Manter assim",
          voltar: "Corrigir",
        });
        if (!mantem) {
          setIsSubmitting(false);
          clearTimeout(focoDoPrecoTimerRef.current);
          focoDoPrecoTimerRef.current = setTimeout(
            () => mostrarEFocarCampo("product-sale-price"),
            300,
          );
          return;
        }
        precoBaixoConfirmadoRef.current = formData.price;
      }

      // A grade do rascunho do cadastro pode ter entrado no banco DEPOIS de a
      // edição abrir (o INSERT que ficou sem resposta gravou atrasado). Inserir de
      // novo a combinação que o banco já tem põe o dobro à venda (o banco só barra
      // SKU e código repetidos, não combinação): antes de gravar, relê o produto.
      // Sem conseguir reler, não grava — repetir a grade é pior que esperar.
      if (
        productId &&
        gradeDoRascunhoPendenteRef.current &&
        formData.variants.some((v) => v.id.startsWith("temp-"))
      ) {
        let doBanco: Product | null = null;
        try {
          doBanco = await fetchProduct(productId);
        } catch (erroDaReleitura) {
          console.warn(
            "[AdminProductFormView] Não consegui reler a grade antes de salvar:",
            erroDaReleitura,
          );
          if (!montadoRef.current) return;
          toast.error(
            "Não consegui conferir se as variações já estão na loja. Nada foi salvo: confira a conexão e toque em Salvar de novo.",
          );
          setIsSubmitting(false);
          return;
        }
        if (!montadoRef.current) return;
        const idsNaTela = new Set(formData.variants.map((v) => v.id));
        const novasNoBanco = (doBanco?.variants ?? []).filter(
          (v) => !idsNaTela.has(v.id) && !deletedVariantIds.includes(v.id),
        );
        if (
          doBanco &&
          juntarVariacoesDeOutroAparelho(formData.variants, novasNoBanco)
            .repetidas
        ) {
          // Fica a do banco (com o estoque de lá) e a tela passa a mostrá-la;
          // a base também, para o próximo Salvar não a tratar como mudança.
          const { stock, variants } = camposDoFormularioDoProduto(doBanco);
          pularOfertaDeRascunhoRef.current = true;
          setCurrentProduct(doBanco);
          setInitialData((base) => ({ ...base, stock, variants }));
          // Pelo formulário de AGORA: o que ela digitou durante a releitura fica.
          setFormData((atual) =>
            formComVariacoes(
              atual,
              juntarVariacoesDeOutroAparelho(atual.variants, novasNoBanco)
                .variants,
            ),
          );
          setChaveDasVariacoes((chave) => chave + 1);
          toast.warning(AVISO_VARIACOES_JA_SALVAS);
          setIsSubmitting(false);
          return;
        }
      }

      // Ressalva da revisão da C5.2: o salvar ESPERA a checagem de duplicidade.
      // Sem este trecho, um clique durante uma checagem em voo (o blur do campo
      // acabou de disparar a RPC) gravava antes do veredito chegar. A checagem
      // aqui é nova — não lê o estado que o blur escreveu — e cobre o produto
      // e cada variação com código. O `isSubmitting` já está true: re-cliques
      // caem na guarda acima enquanto se espera. Falha de rede NÃO bloqueia
      // (conferirCodigoNoBanco devolve "" sem veredito); a colisão real que
      // escapar vira 23505 traduzido pela C5.1.
      const codigoDoProdutoNoSubmit = normalizarCodigoBarras(
        formData.codigoBarras,
      );
      // Só os códigos de variação NOVOS ou TROCADOS precisam de conferência: o
      // que já está salvo é do próprio registro. Salvar anterior que gravou pela
      // metade deixa `initialData` atrás do banco -- aí confere tudo.
      const codigoSalvoDaVariacao = new Map(
        initialData.variants.map((v) => [
          v.id,
          normalizarCodigoBarras(v.codigoBarras || ""),
        ]),
      );
      const conferirTodos =
        !productId || salvarAnteriorGravouProdutoRef.current;
      const aConferir: Array<{
        alvo: "produto" | "variacao";
        codigo: string;
        id?: string;
      }> = [];
      if (codigoDoProdutoNoSubmit) {
        aConferir.push({ alvo: "produto", codigo: codigoDoProdutoNoSubmit });
      }
      for (const variante of formData.variants) {
        const codigoDaVariante = normalizarCodigoBarras(
          variante.codigoBarras || "",
        );
        if (!codigoDaVariante) continue;
        if (
          !conferirTodos &&
          codigoSalvoDaVariacao.get(variante.id) === codigoDaVariante
        ) {
          continue;
        }
        aConferir.push({
          alvo: "variacao",
          codigo: codigoDaVariante,
          id: variante.id,
        });
      }
      // Em paralelo; a primeira recusa NA ORDEM da tela (produto, depois cada
      // variação) é a que a lojista lê, como era quando a fila era em série.
      const mensagens = await Promise.all(
        aConferir.map((c) =>
          conferirCodigoNoBanco(
            c.codigo,
            c.alvo,
            c.id,
            PRAZO_DO_CODIGO_NO_SALVAR_MS,
          ),
        ),
      );
      // A conta mudou (outra aba entrou em outra conta, ou saiu) enquanto o banco
      // conferia: o hook gravaria com a sessão de AGORA uma edição que a conta
      // anterior começou. Nada é gravado; ela confere a conta e salva de novo.
      if (idDaContaViva() !== contaQueComecouOSalvar) {
        toast.error(
          "A conta do painel mudou enquanto você salvava. Nada foi salvo. Confira em qual conta você está e salve de novo.",
        );
        setIsSubmitting(false);
        return;
      }
      const recusa = mensagens.find((m) => m);
      if (recusa) {
        toast.error(recusa);
        setIsSubmitting(false);
        return;
      }

      // O que o formulário grava no produto (campo vazio = `null`, medidas com
      // entrega local = `undefined`: ver `dadosDoProdutoDoFormulario`).
      const { dados: dadosDoFormulario, estoque: pStock } =
        dadosDoProdutoDoFormulario(formData, {
          promocaoLigada: isPromoActive,
          entregaLocal: isLocalShipping,
        });
      const productData = { ...dadosDoFormulario, variants: formData.variants };

      const fim = marcarOperacaoSensivel("salvar-produto");
      let conferiaPreco = false;
      let conferiaPrecoComGrade = false;
      try {
        if (productId) {
          const temSalvarEmTransacao =
            typeof salvarProdutoComGrade === "function";
          // Se a rede cair durante os `await`s anteriores (ex.: conferência de
          // código de barras), abortamos limpo — nunca caímos no caminho legado
          // sem transação, sem `trocasDeValorComoOpcaoNova` e sem `baseUpdatedAt`.
          if (
            temSalvarEmTransacao &&
            typeof navigator !== "undefined" &&
            !navigator.onLine
          ) {
            toast.error(
              "Sem conexão: o produto não foi salvo. Suas alterações continuam nesta tela.",
            );
            setIsSubmitting(false);
            return;
          }
          // 1. Atualizar produto principal. O estoque só vai se a lojista mexeu
          // nele (ou nas variações que o compõem); senão fica o do banco.
          const mexeuNoEstoqueDoProduto = estoqueDoProdutoFoiMexido(
            formData,
            initialData,
          );
          // Uma variação desligada também tem estoque próprio: ela não entra
          // na soma do produto, mas não pode sobrescrever uma edição mais nova.
          const mexeuNoEstoque =
            mexeuNoEstoqueDoProduto ||
            variacoesSoComEstoqueMexido(
              formData.variants,
              initialData.variants,
            ).some((v) => "stockIncrement" in v);
          // SÓ O QUE MUDOU (ver `campos-mexidos-do-produto.ts`): duas pessoas no
          // mesmo produto não podem desfazer o preço, o "ativo" e as fotos uma da
          // outra com a cópia velha de cada campo que a tela leu ao abrir. Depois
          // de um salvar que gravou o produto e terminou pela metade, a
          // comparação com a abertura não vale mais (o banco já tem outro valor
          // que a tela não registrou): aí manda tudo, como antes.
          const mandarTudo = salvarAnteriorGravouProdutoRef.current;
          const variantesAMandar = mandarTudo
            ? formData.variants
            : variacoesQueMudaram(formData.variants, initialData.variants);
          // Produto antigo gravado com o marcador "Sem Imagem" NA FRENTE de fotos
          // reais: o formulário já o tirou da tela, e qualquer salvar o tira do
          // banco (a vitrine mostra `images[0]`). Produto sem foto nenhuma não
          // entra: o marcador ali é só o da exibição, o banco está vazio.
          const fotosDoBanco: unknown = currentProduct?.images;
          const bancoTemMarcadorNaFrenteDeFotos =
            Array.isArray(fotosDoBanco) &&
            soFotosReais(fotosDoBanco).length > 0 &&
            soFotosReais(fotosDoBanco).length !== fotosDoBanco.length;
          const camposQueMudaramNaTela = mandarTudo
            ? dadosDoFormulario
            : camposQueMudaram(
                dadosDoFormulario,
                dadosDoProdutoDoFormulario(initialData, {
                  promocaoLigada:
                    (numeroOpcionalDoCampo(initialData.originalPrice) ?? 0) > 0,
                  entregaLocal: isLocalShipping,
                }).dados,
              );
          const camposDoProduto = bancoTemMarcadorNaFrenteDeFotos
            ? { ...camposQueMudaramNaTela, images: dadosDoFormulario.images }
            : camposQueMudaramNaTela;
          const variantsWithSanitizedSku = variacoesSoComEstoqueMexido(
            variantesAMandar,
            initialData.variants,
          ).map((v) => ({
            ...v,
            sku: v.sku
              ? v.sku.trim().toUpperCase().replace(/\s+/g, "-")
              : undefined,
            codigoBarras: v.codigoBarras
              ? normalizarCodigoBarras(v.codigoBarras)
              : undefined,
          }));
          // A sonda de rede (`isOffline`) pode dizer "fora" por até 15 s com
          // o navegador online. Nesse caso, produto e grade ainda devem ser
          // gravados juntos, sem passar pelo caminho de requisições separadas.
          const salvarEmTransacao =
            temSalvarEmTransacao &&
            (formData.variants.length > 0 || deletedVariantIds.length > 0);
          // Trocar o VALOR de uma opção gravada ("M" -> "GG") cria opção nova;
          // só a grafia segue na mesma linha (ver `troca-de-valor-da-variacao.ts`).
          // Só no salvar em transação: é a RPC que apaga ANTES de gravar a grade e
          // devolve a antiga vendida em `recusadas` sem derrubar o resto.
          const troca = salvarEmTransacao
            ? trocasDeValorComoOpcaoNova(
                variantsWithSanitizedSku,
                formData.variants,
                initialData.variants,
              )
            : {
                variantes: variantsWithSanitizedSku,
                apagar: [] as string[],
                trocas: [] as TrocaDeValor[],
              };
          const updates = {
            ...camposDoProduto,
            variants: productData.variants,
            ...(mexeuNoEstoqueDoProduto ? { stock: Math.max(0, pStock) } : {}),
          };
          // Um UPDATE sem coluna nenhuma não é um pedido válido: sem campo mudado
          // (e sem estoque), o caminho de duas etapas nem chama o banco.
          const haCampoParaGravar =
            Object.keys(camposDoProduto).length > 0 || mexeuNoEstoqueDoProduto;
          // A lista de fotos vai INTEIRA, então salvá-la com a cópia velha apaga a
          // foto que outro aparelho acabou de pôr: mexer nas fotos confere a
          // versão como o estoque (recusa e recarrega em vez de apagar).
          const mexeuNasFotos = camposDoProduto.images !== undefined;
          // A variação existente também vai inteira: até trocar só o código de
          // barras pode devolver o preço próprio antigo de outro aparelho.
          const mexeuNaGradeExistente = variantesAMandar.some(
            (v) => !v.id.startsWith("temp-"),
          );
          // Excluir variação também confere: outro aparelho pode ter ligado a
          // que esta tela vai apagar, com estoque novo (o gatilho do banco avança
          // a versão do produto a cada mudança de variação).
          const excluiuVariacao = deletedVariantIds.length > 0;
          const conferirPreco =
            (temSalvarEmTransacao || navigator.onLine) &&
            (camposDoProduto.price !== undefined ||
              camposDoProduto.costPrice !== undefined ||
              camposDoProduto.originalPrice !== undefined);
          conferiaPreco = conferirPreco;
          conferiaPrecoComGrade = salvarEmTransacao && conferirPreco;
          const conferencia =
            conferirPreco ||
            mexeuNoEstoque ||
            mexeuNasFotos ||
            mexeuNaGradeExistente ||
            excluiuVariacao
              ? {
                  baseUpdatedAt: conferirPreco
                    ? versaoDosPrecosRef.current
                    : currentProduct?.updatedAt,
                }
              : undefined;
          let naoApagadas: string[] = [];
          let produtoSalvo: Product | undefined | null;
          if (salvarEmTransacao) {
            const retorno = await salvarProdutoComGrade(productId, updates, {
              ...conferencia,
              variantes: troca.variantes,
              apagar: [...deletedVariantIds, ...troca.apagar],
            });
            if (!retorno) {
              setIsSubmitting(false);
              return;
            }
            produtoSalvo = retorno.produto;
            naoApagadas = retorno.recusadas;
          } else if (haCampoParaGravar) {
            produtoSalvo = await updateProduct(productId, updates, conferencia);
            if (produtoSalvo === undefined) {
              // O hook já avisou a recusa. Sem gravação, o rascunho e a tela ficam.
              setIsSubmitting(false);
              return;
            }
            salvarAnteriorGravouProdutoRef.current = true;
          }
          // O produto já foi gravado mesmo se a grade falhar depois. A próxima
          // tentativa deve usar a versão devolvida pelo banco, não a da abertura.
          if (produtoSalvo) setCurrentProduct(produtoSalvo);

          // 2. Deletar variantes que foram excluídas localmente — UMA por vez: o
          // banco recusa apagar variação que já está num pedido (23503), e num
          // lote só a vendida seguraria as que podiam sair. A recusa não pode
          // impedir o passo 3: o produto já foi gravado e perder aqui o estoque e
          // o preço das outras variações era o salvar pela metade.
          if (!salvarEmTransacao && deletedVariantIds.length > 0) {
            try {
              await deleteVariants(deletedVariantIds);
            } catch (erroAoApagar) {
              // O hook já avisou o motivo (toast) e diz quais ficaram no banco
              // (`recusadas`); sem essa lista, nenhuma pode ser dada como apagada.
              console.warn(
                "[AdminProductFormView] Variação não apagada:",
                erroAoApagar,
              );
              const recusadas = (erroAoApagar as { recusadas?: unknown })
                ?.recusadas;
              naoApagadas = Array.isArray(recusadas)
                ? recusadas.map(String)
                : [...deletedVariantIds];
            }
          }
          let formAposRecusas = formData;
          if (deletedVariantIds.length > 0) {
            // As apagadas de verdade saem da fila; as recusadas voltam para a
            // lista (para a lojista poder DESLIGAR a variação) e também saem dela.
            setDeletedVariantIds([]);
          }
          // A antiga de uma troca de valor que o banco recusou apagar (já tem
          // venda) NÃO é exclusão que falhou: ficou guardada desligada, como
          // pedido. Ela tem a frase própria, e a linha dela já está na tela.
          const trocasGuardadas = troca.trocas.filter((t) =>
            naoApagadas.includes(t.idAntigo),
          );
          const idsDasTrocas = new Set(troca.trocas.map((t) => t.idAntigo));
          const exclusoesRecusadas = naoApagadas.filter(
            (id) => !idsDasTrocas.has(id),
          );
          const devolvidas = initialData.variants.filter((v) =>
            exclusoesRecusadas.includes(v.id),
          );
          if (devolvidas.length > 0) {
            formAposRecusas = formComVariacoes(formData, [
              ...formData.variants,
              ...devolvidas,
            ]);
            setFormData(formAposRecusas);
          }

          // Só o caminho antigo (offline) grava a grade separadamente.
          // Online, produto, exclusões e grade já foram gravados pela RPC.
          if (!salvarEmTransacao && variantsWithSanitizedSku.length > 0) {
            await upsertVariants(productId, variantsWithSanitizedSku);
          }

          // O resto foi salvo, mas alguma variação não pôde ser excluída: dizer
          // qual, e NÃO sair para a lista como se tudo tivesse dado certo. O
          // formulário passa a ser o que está no banco (recusadas de volta).
          if (naoApagadas.length > 0) {
            // A variação NOVA deste salvar já foi inserida e ganhou id de
            // verdade, mas o formulário ainda a guarda com o id provisório
            // (`temp-…`): um segundo Salvar a inseriria de novo (duas linhas no
            // banco, o dobro à venda). Por isso o formulário RELÊ o banco.
            let doBanco: Product | null = null;
            try {
              doBanco = await fetchProduct(productId);
            } catch (erroDaReleitura) {
              console.warn(
                "[AdminProductFormView] Não consegui reler o produto:",
                erroDaReleitura,
              );
            }
            if (doBanco) {
              const campos = camposDoFormularioDoProduto(doBanco);
              setFormData(campos);
              setInitialData(campos);
              setCurrentProduct(doBanco);
              versaoDosPrecosRef.current = doBanco.updatedAt;
              setIsPromoActive(!!doBanco.originalPrice);
            } else if (
              formData.variants.some((v) => v.id.startsWith("temp-")) ||
              // A opção nova da troca também foi inserida, com id que a tela não
              // tem: salvar de novo regravaria a linha antiga com o valor novo.
              troca.trocas.length > 0
            ) {
              setPrecisaRecarregar(true);
              toast.error(
                "As variações novas já foram gravadas, mas não consegui reler o produto. Recarregue a tela antes de salvar de novo: salvar agora repetiria essas variações.",
                { duration: 30000 },
              );
            } else {
              setInitialData(formAposRecusas);
            }
            // O rascunho só sai DEPOIS da releitura e do formulário já trocado: o
            // salvamento automático agendado antes não pode regravá-lo, no meio da
            // espera, com a variação nova ainda como `temp-…` (restaurá-lo
            // inseriria a variação de novo).
            const chaveDoRascunho = chaveDoRascunhoDoProduto(userId, productId);
            if (chaveDoRascunho) {
              apagarRascunhoDoProdutoPelaChave(chaveDoRascunho);
            }
            for (const guardada of trocasGuardadas) {
              toast.warning(fraseDaTrocaGuardada(guardada), {
                duration: 15000,
              });
            }
            if (exclusoesRecusadas.length > 0) {
              const quais =
                devolvidas.length > 0
                  ? devolvidas.map((v) => `${v.name}: ${v.value}`).join(", ")
                  : "uma variação";
              toast.error(
                textoVariacoesNaoExcluidas(quais, devolvidas.length),
                {
                  duration: 15000,
                },
              );
            }
            setIsSubmitting(false);
            return;
          }

          // Gravar a grade também muda a versão do produto pelo gatilho. Não
          // guardar a versão anterior à grade como base do próximo salvar.
          if (
            !salvarEmTransacao &&
            (formData.variants.length > 0 || deletedVariantIds.length > 0)
          ) {
            try {
              const relido = await fetchProduct(productId);
              if (relido) setCurrentProduct(relido);
              else setCurrentProduct({ ...produtoSalvo, updatedAt: undefined });
            } catch {
              setCurrentProduct({ ...produtoSalvo, updatedAt: undefined });
            }
          }
        } else {
          // Este formulário já criou o produto e a ida para a edição não
          // aconteceu (o App descarta uma navegação a menos de 400 ms de outra).
          // Um segundo addProduct seria a cópia que a trava existe para impedir.
          if (produtoNovoJaCriadoRef.current) {
            toast.error(
              "Este produto já foi criado. Abra-o na lista de produtos para terminar a edição.",
            );
            setIsSubmitting(false);
            return;
          }
          const variantsWithSanitizedSku = formData.variants.map((v) => ({
            ...v,
            sku: v.sku
              ? v.sku.trim().toUpperCase().replace(/\s+/g, "-")
              : undefined,
            codigoBarras: v.codigoBarras
              ? normalizarCodigoBarras(v.codigoBarras)
              : undefined,
          }));
          idDoProdutoNovoRef.current ??= gerarUuidV4();
          // O rascunho guarda o ID da tentativa ANTES de ela sair: se a resposta
          // se perder, o F5 traz o mesmo ID de volta.
          const guardarRascunhoComOId = (idDoFormulario: string) => {
            const chaveDoRascunhoNovo = chaveDoRascunhoDoProduto(userId);
            if (!chaveDoRascunhoNovo || descartadoAoSairRef.current) return;
            try {
              localStorage.setItem(
                chaveDoRascunhoNovo,
                serializarRascunhoDoProduto({ ...formData, idDoFormulario }),
              );
              gravouRascunhoRef.current = chaveDoRascunhoNovo;
            } catch (erro) {
              console.warn(
                "[AdminProductFormView] Não consegui guardar o rascunho antes de publicar:",
                erro,
              );
            }
          };
          guardarRascunhoComOId(idDoProdutoNovoRef.current);
          const criado = await addProduct(
            {
              ...productData,
              stock: Math.max(0, pStock),
              sold: 0,
              variants: variantsWithSanitizedSku,
            },
            {
              idDoFormulario: idDoProdutoNovoRef.current,
              // O ID do rascunho era de outra ficha (apagada ou de outro
              // produto): o cadastro usa um novo e a tela passa a guardá-lo.
              aoTrocarOIdDoFormulario: (idNovo) => {
                idDoProdutoNovoRef.current = idNovo;
                guardarRascunhoComOId(idNovo);
              },
            },
          );
          if (criado) {
            // Trava o auto-save antes de tirar o rascunho de "Novo produto".
            produtoNovoJaCriadoRef.current = true;
            idDoProdutoNovoRef.current = null;
            rascunhoRecuperadoRef.current = null;
            // A lista abre na página 1, sem filtro, para mostrar a nova ficha.
            avisarProdutoNovoCadastrado();
          }

          // A grade pode estar pendente, ou o reenvio só confirmou o primeiro
          // INSERT. Leve o rascunho à edição: não diga "Salvo" sobre as mudanças
          // feitas para o reenvio, nem deixe esses dados em "Novo produto".
          if (
            criado &&
            (criado.variantesNaoSalvas ||
              criado.ativacaoNaoConfirmada ||
              criado.recuperadoAposConflito)
          ) {
            try {
              const chaveDeEdicao = chaveDoRascunhoDoProduto(userId, criado.id);
              if (chaveDeEdicao) {
                localStorage.setItem(
                  chaveDeEdicao,
                  serializarRascunhoDoProduto({
                    ...formData,
                    variacoesPendentes:
                      !!criado.variantesNaoSalvas ||
                      formData.variants.length > 0,
                  }),
                );
              }
            } catch (erroDeCota) {
              // Sem rascunho a lojista perde só a digitação da grade; com a chave
              // de produto novo de pé ela criaria a cópia. Apagar vence.
              console.warn(
                "[AdminProductFormView] Não consegui guardar o rascunho de edição:",
                erroDeCota,
              );
            }
            const chaveDoNovo = chaveDoRascunhoDoProduto(userId);
            if (chaveDoNovo) apagarRascunhoDoProdutoPelaChave(chaveDoNovo);
            const grade = criado.variantesNaoSalvas;
            let edicaoAberta = false;
            const abrirEdicao = () => {
              if (edicaoAberta) return;
              edicaoAberta = true;
              onNavigate("admin-product-form", criado.id, true);
            };
            limparRascunhosDoForm();
            setIsSubmitting(false);
            onSetDirty?.(false);
            if (criado.ativacaoNaoConfirmada) {
              const podeAbrirEdicao = () =>
                montadoRef.current &&
                idDaContaViva() === contaQueComecouOSalvar;
              toast.error(
                criado.ativacaoNaoConfirmada.semResposta
                  ? "As variações foram salvas, mas a rede não confirmou se o produto foi ativado."
                  : "As variações foram salvas, mas o produto ficou desligado.",
                {
                  description:
                    'Na ficha, ligue "Aparece na loja" se estiver desligado e toque em Salvar. Não precisa criar outro produto.',
                  duration: 30000,
                  action: {
                    label: "Tentar de novo",
                    onClick: () => {
                      if (podeAbrirEdicao()) abrirEdicao();
                    },
                  },
                },
              );
              if (podeAbrirEdicao()) abrirEdicao();
              return;
            }
            // Sem resposta da rede o hook já avisou para conferir a grade.
            if (grade && !grade.semResposta) {
              toast.error(
                `O produto foi criado, mas as variações NÃO foram salvas.${
                  grade.motivo ? ` ${grade.motivo}` : ""
                } Ele está desligado. Você está na edição dele: corrija e toque em Salvar para tentar de novo -- isso atualiza este produto, não cria outro.`,
                { duration: 30000 },
              );
            } else if (!grade && criado.recuperadoAposConflito) {
              toast.info(
                "O produto já foi criado. Confira os dados na edição.",
              );
            }
            abrirEdicao();
            return;
          }
        }

        if (!montadoRef.current) {
          if (!productId) {
            idDoProdutoNovoRef.current = null;
            rascunhoRecuperadoRef.current = null;
            gravouRascunhoRef.current = null;
            const chaveParaApagar = chaveDoRascunhoDoProduto(userId);
            if (chaveParaApagar)
              apagarRascunhoDoProdutoPelaChave(chaveParaApagar);
          }
          return;
        }
        salvouComSucesso = true;
        if (!productId) {
          idDoProdutoNovoRef.current = null;
          rascunhoRecuperadoRef.current = null;
        }
        gravouRascunhoRef.current = null;
        setIsSubmitting(false);
        setShowSuccess(true);
        // Achado da re-revisão da #98: iguala formData/initialData depois de
        // publicar, para o auto-save já agendado (efeito acima) encontrar
        // isDirty=false e não regravar a chave que a linha abaixo acabou de
        // remover — sem isto, o timer pendente na última edição publica o
        // rascunho de volta ~1s depois.
        limparRascunhosDoForm();
        setInitialData(formData);
        const chaveParaApagar = chaveDoRascunhoDoProduto(userId, productId);
        if (chaveParaApagar) apagarRascunhoDoProdutoPelaChave(chaveParaApagar);

        // #98 (ADMIN-060): guardado em ref e cancelado no unmount (efeito
        // logo abaixo) — sem isto, sair da tela na janela de "Salvo" ainda
        // deixava esta navegação disparar 1,5s depois, com o componente já
        // desmontado.
        successTimerRef.current = setTimeout(() => {
          successTimerRef.current = null;
          onSetDirty?.(false);
          onNavigate("admin-products", undefined, true);
        }, 1500);
      } catch (error) {
        if ((error as { gradeGravada?: boolean })?.gradeGravada) {
          setPrecisaRecarregar(true);
          const chaveDoRascunho = chaveDoRascunhoDoProduto(userId, productId);
          if (chaveDoRascunho)
            apagarRascunhoDoProdutoPelaChave(chaveDoRascunho);
        }
        const atual = (error as { produtoAtual?: Product })?.produtoAtual;
        if (atual) {
          const {
            stock,
            variants,
            images: fotosDoBanco,
            price,
            costPrice,
            originalPrice,
          } = camposDoFormularioDoProduto(atual);
          // A junção abaixo mantém o preço próprio que ela editou mesmo quando
          // outro aparelho gravou outro: o segundo salvar o gravaria por cima sem
          // ela ver. Confirma antes, também quando ela só mexeu na grade.
          const precosDaGrade = precosDaGradeEmConflito(
            formData.variants,
            initialData.variants,
            variants,
          );
          // Na recuperação de uma versão nova no banco: se os três preços que a
          // lojista viu ao abrir ainda valem (ex.: venda no app/balcão alterou
          // só o estoque), avançamos a versão dos preços para ela conseguir
          // salvar sem loop. Se algum preço mudou no banco, abrimos o quadro de
          // comparação com "Confirmar preço digitado" antes de gravar por cima.
          const precosDoProdutoIguais =
            price === initialData.price &&
            costPrice === initialData.costPrice &&
            originalPrice === initialData.originalPrice;
          if (
            (conferiaPrecoComGrade && atual.updatedAt) ||
            precosDaGrade.length > 0
          ) {
            setConflitoDePrecosComGrade({
              price,
              costPrice,
              originalPrice,
              updatedAt: atual.updatedAt,
              grade: precosDaGrade,
              travarBotao: true,
            });
          } else if (!conferiaPrecoComGrade && precosDoProdutoIguais) {
            versaoDosPrecosRef.current = atual.updatedAt;
          } else if (
            !conferiaPrecoComGrade &&
            conferiaPreco &&
            atual.updatedAt &&
            !precosDoProdutoIguais
          ) {
            setConflitoDePrecosComGrade({
              price,
              costPrice,
              originalPrice,
              updatedAt: atual.updatedAt,
              grade: [],
              travarBotao: false,
            });
          }
          // Troca o produto-base: o efeito do rascunho rodaria de novo e
          // ofereceria restaurar o que a lojista já tem na tela.
          pularOfertaDeRascunhoRef.current = true;
          // As fotos seguem o mesmo caminho do estoque: o produto-base passa a ser
          // o do banco de agora, e o formulário junta a lista dela com a do outro
          // aparelho (ver `fotosAposConflito`).
          const images = fotosAposConflito(
            formData.images,
            initialData.images,
            fotosDoBanco,
          );
          setCurrentProduct(atual);
          setInitialData({
            ...initialData,
            stock,
            variants,
            images: fotosDoBanco,
          });
          // Variação que OUTRO aparelho criou nesse meio-tempo volta ao
          // formulário (a menos que a lojista a tenha excluído aqui). Se ficasse
          // de fora, "base − formulário" deixaria de ser só o que ela excluiu, e
          // o rascunho gravado a seguir faria Restaurar + Salvar apagá-la
          // (ver `variacoesExcluidasNoRascunho`).
          const idsNoFormulario = new Set(formData.variants.map((v) => v.id));
          // A excluída aqui que o outro aparelho MEXEU (ligou, mudou estoque...)
          // sai da fila e volta à lista com os dados novos: com a base já em
          // dia, o próximo Salvar a apagaria sem a lojista ter visto a mudança.
          // A que ninguém mexeu segue na fila (exclusão intencional).
          const aberturaPorId = new Map(
            initialData.variants.map((v) => [v.id, v]),
          );
          const voltaramDaExclusao = variants.filter((hoje) => {
            const antes = aberturaPorId.get(hoje.id);
            return (
              deletedVariantIds.includes(hoje.id) &&
              antes !== undefined &&
              variacaoMudou(hoje, antes)
            );
          });
          const idsQueVoltaram = new Set(voltaramDaExclusao.map((v) => v.id));
          if (idsQueVoltaram.size > 0) {
            setDeletedVariantIds((fila) =>
              fila.filter((id) => !idsQueVoltaram.has(id)),
            );
          }
          const idsExcluidosAqui = new Set(
            deletedVariantIds.filter((id) => !idsQueVoltaram.has(id)),
          );
          const gradeMesclada = variacoesAposConflito(
            formData.variants,
            initialData.variants,
            variants,
            estoqueQueAPrimeiraVariacaoHerda({ stock, variants }),
          );
          const mescladasPorId = new Map(gradeMesclada.map((v) => [v.id, v]));
          const criadasEmOutroAparelho = variants
            .filter(
              (v) => !idsNoFormulario.has(v.id) && !idsExcluidosAqui.has(v.id),
            )
            // A nova pode trazer o preço digitado que precisa de confirmação.
            .map((v) => mescladasPorId.get(v.id) ?? v);
          // A troca já está no banco. A junção não a refaz; só resta avisar
          // quando a antiga foi guardada para os pedidos.
          const trocasJaFeitas = trocasJaGravadasNoBanco(
            formData.variants,
            initialData.variants,
            variants,
          );
          const gradeRecarregada = juntarVariacoesDeOutroAparelho(
            // As novas do banco entram pelo juntador para manter a conferência
            // de combinação repetida e respeitar as exclusões feitas aqui.
            gradeMesclada.filter((v) => idsNoFormulario.has(v.id)),
            criadasEmOutroAparelho,
          );
          setFormData(
            formComVariacoes(
              { ...formData, stock, variants, images },
              gradeRecarregada.variants,
            ),
          );
          if (gradeRecarregada.repetidas) {
            toast.warning(AVISO_COMBINACAO_JA_CRIADA);
          }
          const avisoDasVoltadas =
            avisoDeVariacoesAlteradasEmOutroAparelho(voltaramDaExclusao);
          if (avisoDasVoltadas) toast.warning(avisoDasVoltadas);
          for (const feita of trocasJaFeitas) {
            toast.warning(fraseDaTrocaGuardada(feita), { duration: 15000 });
          }
        }
        setIsSubmitting(false);
        console.error("Erro ao salvar produto:", error);
        // Laudo 0109 (A12): o toast ficou no hook (useProducts traduz o erro
        // com mensagemAmigavelErroProduto e já avisou) — a tela não repete
        // com um aviso genérico por cima (era o "dois toasts empilhados").
      } finally {
        fim();
      }
    } finally {
      if (!salvouComSucesso) {
        salvandoProdutoRef.current = false;
        if (montadoRef.current) setIsSubmitting(false);
      }
    }
  };

  // #98 (ADMIN-060): cancela o setTimeout de navegação pós-sucesso se o
  // componente desmontar antes dele disparar (ex.: admin clica em Voltar
  // logo depois de salvar).
  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
      cancelarEnvioRef.current?.();
      if (successTimerRef.current) clearTimeout(successTimerRef.current);
    };
  }, []);

  // --- Código interno automático -------------------------------------------
  // Códigos que a loja já usa (os das variações são ÚNICOS na loja; os dos
  // produtos podem repetir, mas evitar também deixa tudo mais legível), para o
  // automático não nascer igual a um existente. Melhor esforço: a lista pode
  // não ter chegado — a grade e o salvar conferem de novo.
  const codigosOcupados = useMemo(
    () => [
      ...skusDaLoja,
      ...products.map((p: { sku?: string | null }) => p.sku ?? ""),
    ],
    [skusDaLoja, products],
  );
  const prefixoAuto = prefixoDoCodigo(formData.category ?? "", formData.name);
  const codigoAuto =
    skuAutomatico && sufixoAuto !== ""
      ? montarCodigoAutomatico(prefixoAuto, sufixoAuto)
      : "";

  const alternarSkuAutomatico = () => {
    if (skuAutomatico) {
      // Desligar devolve o que ela tinha (digitado ou já salvo).
      setSkuAutomatico(false);
      setFormData((prev) => ({ ...prev, sku: skuManualGuardado.current }));
      return;
    }
    skuManualGuardado.current = formData.sku;
    setSufixoAuto(sufixoLivre(prefixoAuto, codigosOcupados));
    setSkuAutomatico(true);
  };
  const gerarOutroSku = () =>
    setSufixoAuto(sufixoLivre(prefixoAuto, codigosOcupados));

  // Enquanto o automático está ligado, o código vale no formulário (e por isso
  // vai no rascunho, no "tem alteração" e no salvar, sem caminho próprio).
  // Só roda por ação dela: desligado, nunca escreve em `formData.sku`.
  useEffect(() => {
    if (codigoAuto === "") return;
    setFormData((prev) =>
      prev.sku === codigoAuto ? prev : { ...prev, sku: codigoAuto },
    );
  }, [codigoAuto]);

  // A marca "frete grátis" do produto só vale com a regra "Só produtos
  // marcados" em algum canal (cidade ou Brasil). Sem a configuração da loja
  // carregada (ou em teste), não afirma nada.
  const freteDeProdutoSemEfeito = useMemo(
    () =>
      typeof config?.freeShippingMin === "number" &&
      !produtoTemFreteGratisPrometido(
        promessasDeFrete(config as ConfigDeFrete),
        true,
      ),
    [config],
  );

  // Combina os dois estados de erro do código de barras do produto (ver o
  // comentário perto das declarações de estado, acima) para o render e para
  // este gate — a duplicidade de REDE não bloqueia sozinha por mais tempo do
  // que o campo continuar com o mesmo valor que a gerou.
  const codigoBarrasError = codigoBarrasErroLocal || codigoBarrasErroRede;

  // "Avisar quando o estoque chegar a": derivado do texto, sem estado próprio —
  // o erro some no instante em que o texto volta a ser válido.
  const estoqueMinimoError = lerEstoqueMinimo(formData.estoqueMinimo).erro;

  // Peso e medidas negativos: só valem com entrega nacional (com entrega local
  // a seção nem aparece, e um valor antigo escondido não pode travar o salvar).
  const pesoError = isLocalShipping ? "" : erroDaMedida(formData.weightKg);
  const larguraError = isLocalShipping ? "" : erroDaMedida(formData.widthCm);
  const alturaError = isLocalShipping ? "" : erroDaMedida(formData.heightCm);
  const comprimentoError = isLocalShipping
    ? ""
    : erroDaMedida(formData.lengthCm);
  const medidaComErro = !!(
    pesoError ||
    larguraError ||
    alturaError ||
    comprimentoError
  );

  const isValid =
    camposObrigatorios.name &&
    camposObrigatorios.description &&
    formData.price &&
    formData.stock &&
    formData.category !== "" &&
    Number.parseFloat(formData.price) > 0 &&
    Number(formData.stock) >= 0 &&
    !skuError &&
    !codigoBarrasError &&
    !variacaoComCodigoBarrasDuplicado &&
    !variacaoComSkuDuplicado &&
    !priceError &&
    (!costError || costError.startsWith("Aviso")) &&
    !originalPriceError &&
    !promocaoSemPrecoOriginal &&
    !estoqueMinimoError &&
    !medidaComErro &&
    !stockError;

  // UMA conta para o botão e para o aviso (se fossem duas, divergiriam: um
  // botão cinza sem frase, ou uma frase sobre um botão ligado). `null` = nada
  // impede publicar por validação/envio de foto. Offline tem banner próprio.
  // Enquanto envia foto, a frase é a do envio; passado o envio, a de
  // validação -- e uma foto que FALHOU nunca entra aqui (não bloqueia).
  const temErroNoCampo = !!(
    skuError ||
    codigoBarrasError ||
    variacaoComCodigoBarrasDuplicado ||
    variacaoComSkuDuplicado ||
    priceError ||
    (costError && !costError.startsWith("Aviso")) ||
    originalPriceError ||
    estoqueMinimoError ||
    medidaComErro ||
    stockError
  );
  const motivoDoBloqueio: string | null = isOffline
    ? null
    : isImageUploading
      ? motivoDoEnvioDeFotos(progressoDoEnvio, isUploadingAdjusted)
      : isValid
        ? null
        : motivoDoBloqueioDoProduto(
            camposObrigatorios,
            temErroNoCampo,
            !!productId,
            promocaoSemPrecoOriginal,
          );
  // A mesma causa, em poucas palavras, para a linha única da barra de baixo.
  const fraseCurtaDaBarra = isImageUploading
    ? fraseCurtaDoEnvioDeFotos(progressoDoEnvio, isUploadingAdjusted)
    : fraseCurtaDoBloqueio(
        camposObrigatorios,
        temErroNoCampo,
        promocaoSemPrecoOriginal,
      );
  const mexeuNoValor = (digitado: string, anterior: string) =>
    numeroOpcionalDoCampo(digitado) !== numeroOpcionalDoCampo(anterior);
  const promocaoNaAbertura =
    (numeroOpcionalDoCampo(initialData.originalPrice) ?? 0) > 0;
  const mexeuNoPrecoDeAntes = (dados = formData) =>
    mexeuNoValor(dados.originalPrice, initialData.originalPrice) ||
    isPromoActive !== promocaoNaAbertura;
  const textoDoPreco = (valor: string) => {
    const numero = numeroOpcionalDoCampo(valor);
    return numero == null ? "não informado" : formatCurrency(numero);
  };
  // Preço próprio vazio = a variação segue o preço do produto ("Auto" na grade).
  const textoDoPrecoDaGrade = (valor: number | null | undefined) =>
    valor == null ? "automático" : formatCurrency(valor);
  const linhaDoPrecoEmConflito = (
    rotulo: string,
    atual: string,
    digitado: string,
    mexeu: boolean,
  ) =>
    mexeu && (
      <p>
        {rotulo} · Atual: {textoDoPreco(atual)} · Digitado:{" "}
        {textoDoPreco(digitado)}
      </p>
    );
  const confirmarPrecosDoRascunho = () => {
    if (!conflitoDePrecosComGrade) return;
    const { price, costPrice, originalPrice, updatedAt } =
      conflitoDePrecosComGrade;
    const precos = { price, costPrice, originalPrice };
    // Só confirma a versão mostrada. Outra escrita entre o aviso e Salvar
    // volta a ser recusada. Os preços não editados passam a mostrar os do banco.
    // Os da grade já estão na tela como ela digitou (ver `variacoesAposConflito`).
    if (updatedAt !== undefined) versaoDosPrecosRef.current = updatedAt;
    setInitialData((anterior) => ({ ...anterior, ...precos }));
    setFormData((anterior) => ({
      ...anterior,
      price: mexeuNoValor(anterior.price, initialData.price)
        ? anterior.price
        : precos.price,
      costPrice: mexeuNoValor(anterior.costPrice, initialData.costPrice)
        ? anterior.costPrice
        : precos.costPrice,
      originalPrice: mexeuNoPrecoDeAntes(anterior)
        ? anterior.originalPrice
        : precos.originalPrice,
    }));
    if (!mexeuNoPrecoDeAntes()) {
      setIsPromoActive((numeroOpcionalDoCampo(precos.originalPrice) ?? 0) > 0);
    }
    setConflitoDePrecosComGrade(null);
  };
  const botaoDeSalvarDesligado =
    isSubmitting ||
    showSuccess ||
    precisaRecarregar ||
    conflitoDePrecosComGrade?.travarBotao === true ||
    isOffline ||
    motivoDoBloqueio !== null;

  const acaoDoFormAposDescargaRef = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    acaoDoFormAposDescargaRef.current = () => {
      if (motivoDoBloqueio !== null) {
        if (!isImageUploading) {
          const id = idDoCampoDoBloqueio();
          if (id) mostrarEFocarCampo(id);
        }
        return;
      }
      void handleSubmit();
    };
  });
  useEffect(() => {
    if (acaoDoFormAposDescarga === "validando") {
      setAcaoDoFormAposDescarga("enviar");
      return;
    }
    if (acaoDoFormAposDescarga === "enviar") {
      aguardandoDescargaDoFormRef.current = false;
      setAcaoDoFormAposDescarga(null);
      acaoDoFormAposDescargaRef.current();
    }
  }, [acaoDoFormAposDescarga]);

  // B3 da 2a revisao: produto pediu para editar mas nao carregou —
  // formulario vazio editavel e armadilha (save destrutivo). Erro na tela.
  if (productId && !isLoading && !currentProduct) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center bg-admin-bg px-5 text-center text-white">
        <div className="flex size-16 items-center justify-center rounded-full border border-red-500/20 bg-red-500/10">
          <AlertTriangle className="size-8 text-rose-300" />
        </div>
        <p className="mt-6 text-lg font-bold text-rose-300">
          Não foi possível carregar este produto
        </p>
        <p className="mt-2 text-sm leading-relaxed text-zinc-300">
          Verifique a conexão — o formulário fica bloqueado para proteger os
          dados
        </p>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
          <button
            onClick={() => window.location.reload()}
            className="min-h-11 rounded-lg border border-solid border-admin-border bg-white/5 px-4 py-2 text-[11px] font-black uppercase tracking-widest text-white hover:border-amber-500/30"
          >
            Recarregar
          </button>
          {/* Sem isto, com sinal fraco a lojista só saía recarregando. */}
          <button
            onClick={() => onNavigate("admin-products")}
            className="min-h-11 rounded-lg border border-solid border-admin-border bg-transparent px-4 py-2 text-[11px] font-black uppercase tracking-widest text-zinc-300 hover:border-amber-500/30 hover:text-white"
          >
            Voltar para Produtos
          </button>
        </div>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="min-h-screen animate-pulse select-none bg-zinc-950 pb-12 text-white">
        {/* Background Decor */}
        <div className="pointer-events-none fixed inset-0 overflow-hidden">
          <div className="absolute right-0 top-0 h-[500px] w-[500px] rounded-full bg-emerald-500/5 blur-[120px]" />
          <div className="absolute bottom-0 left-0 h-[500px] w-[500px] rounded-full bg-blue-500/5 blur-[120px]" />
        </div>

        <header className="sticky top-0 z-30 border-b border-admin-border bg-zinc-950/80 px-4 py-3 backdrop-blur-md md:px-6 md:py-4">
          <div className="mx-auto flex max-w-5xl items-center justify-between">
            <div className="flex items-center gap-3 md:gap-4">
              <div className="size-9 rounded-xl border border-admin-border bg-white/5 md:size-10" />
              <div className="space-y-1.5">
                <Skeleton className="h-4 w-32 rounded bg-white/5" />
                <Skeleton className="hidden h-3 w-48 rounded bg-white/5 sm:block" />
              </div>
            </div>
            <Skeleton className="h-10 w-24 rounded-xl border border-admin-border bg-white/5" />
          </div>
        </header>

        <div className="mx-auto max-w-screen-xl space-y-8 p-6">
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
            {/* Left Column */}
            <div className="space-y-8 lg:col-span-8">
              {/* Photos section */}
              <div className="space-y-6 rounded-[2.5rem] border border-admin-border bg-zinc-900/20 p-6">
                <div className="flex items-center justify-between">
                  <Skeleton className="h-4.5 w-24 rounded bg-white/5" />
                </div>
                <div className="flex gap-6">
                  <Skeleton className="size-36 shrink-0 rounded-3xl bg-white/5" />
                  <Skeleton className="size-36 shrink-0 rounded-3xl bg-white/5" />
                </div>
              </div>

              {/* General Data section */}
              <div className="space-y-6 rounded-[2.5rem] border border-admin-border bg-zinc-900/20 p-6">
                <Skeleton className="h-4.5 w-32 rounded bg-white/5" />
                <div className="space-y-3">
                  <Skeleton className="h-3 w-20 rounded bg-white/5" />
                  <Skeleton className="h-14 w-full rounded-2xl bg-white/5" />
                </div>
                <div className="space-y-3">
                  <Skeleton className="h-3 w-28 rounded bg-white/5" />
                  <Skeleton className="h-32 w-full rounded-3xl bg-white/5" />
                </div>
              </div>
            </div>

            {/* Right Column */}
            <div className="space-y-8 lg:col-span-4">
              <div className="space-y-6 rounded-[2.5rem] border border-admin-border bg-zinc-900/20 p-6">
                <Skeleton className="h-4.5 w-24 rounded bg-white/5" />
                {[1, 2, 3].map((i) => (
                  <div key={i} className="flex items-center justify-between">
                    <div className="space-y-1">
                      <Skeleton className="h-3 w-16 rounded bg-white/5" />
                      <Skeleton className="h-2 w-24 rounded bg-white/5" />
                    </div>
                    <Skeleton className="h-6 w-10 rounded-full bg-white/5" />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const priceVal = Number.parseFloat(formData.price) || 0;
  const costPriceVal = Number.parseFloat(formData.costPrice) || 0;
  const temCustoInformado =
    String(formData.costPrice ?? "").trim() !== "" &&
    Number.isFinite(Number.parseFloat(String(formData.costPrice ?? ""))) &&
    costPriceVal >= 0;
  const originalPriceVal = Number.parseFloat(formData.originalPrice) || 0;
  // A prévia da promoção sai da MESMA função da loja (`precoDeVitrine`): o
  // preço anunciado é o menor entre as variações ativas com estoque, e o "De"
  // riscado e o selo "-X%" só existem quando esse preço é menor que o "De".
  const vitrine = precoDeVitrine({
    price: priceVal,
    originalPrice: originalPriceVal || null,
    variants: formData.variants,
  });
  const dicaDescontoPorOpcao =
    isPromoActive && priceVal > 0 && !originalPriceError
      ? dicaDoDescontoPorOpcao({
          preco: priceVal,
          precoOriginal: originalPriceVal || null,
          variacoes: formData.variants,
        })
      : null;
  // O lucro é pelo MENOR preço que a cliente paga (o da vitrine), não pelo
  // preço-base: variação com preço próprio menor muda o lucro. Preço próprio
  // zero é preço cobrado (brinde), como no servidor. Sem opção à venda (tudo
  // esgotado ou desligado) vale o preço-base, como antes.
  const temOpcaoAVenda = formData.variants.some(
    (v) => v.active && (v.stockIncrement ?? 0) > 0,
  );
  const precoDoLucro = temOpcaoAVenda ? vitrine.preco : priceVal;
  const lucroUnit = precoDoLucro - costPriceVal;
  const rotuloDoLucro =
    temOpcaoAVenda && vitrine.aPartirDe ? "Menor lucro" : "Lucro";
  const marginPct =
    precoDoLucro > 0
      ? Math.round((lucroUnit / precoDoLucro) * 10000) / 100
      : lucroUnit < 0
        ? -100
        : 0;
  // Quatro rótulos em palavras simples: prejuízo, sem lucro, lucro baixo
  // (< 30%) e lucro bom.
  const [analiseDoLucro, corDoLucro] =
    marginPct < 0
      ? ["Prejuízo", "text-rose-300"]
      : marginPct === 0
        ? ["Sem lucro", "text-amber-300"]
        : marginPct < 30
          ? ["Lucro baixo (menos de 30%)", "text-amber-300"]
          : ["Lucro bom", "text-emerald-300"];
  // Frete (PAC/SEDEX) vai até 30 kg: acima disso, quem pensa em gramas digitou 350.
  const pesoVal = Number.parseFloat(formData.weightKg);
  const pesoEmGramasTalvez =
    !pesoError && pesoVal > 30
      ? {
          kg: (pesoVal / 1000).toLocaleString("pt-BR", {
            minimumFractionDigits: 3,
            maximumFractionDigits: 3,
          }),
          g: pesoVal.toLocaleString("pt-BR"),
        }
      : null;
  const hasActiveVariants = formData.variants.some((v) => v.active);
  const avisoDeEstoqueSemVariacao =
    formData.variants.length > 0 &&
    !hasActiveVariants &&
    formData.stock.trim() !== "" &&
    !stockError
      ? Number(formData.stock) === 0
        ? "Com estoque 0, o produto ficará esgotado."
        : formData.isActive
          ? "Com estoque acima de 0, o produto será vendido sem escolha de variação."
          : "Com “Aparece na loja” desligado, o produto fica oculto ao salvar. Para vendê-lo sem escolha de variação, ligue a opção e salve."
      : "";

  const avisaMedidasPadrao = [
    formData.weightKg,
    formData.lengthCm,
    formData.widthCm,
    formData.heightCm,
  ].some((medida) => Number(medida) === 0);
  // O "Por" da promoção é o próprio preço de venda; o "De" é só riscado.
  // Rascunho antigo pode trazer o preço como número, não como texto: lê como
  // texto para não quebrar a tela ao reabrir um produto novo.
  const precoDeVendaSalvo = productId
    ? (numeroOpcionalDoCampo(String(initialData.price ?? "")) ?? 0)
    : 0;
  // Os dois valores do aviso saem do MESMO leitor que grava o produto
  // (`numeroOpcionalDoCampo`): "14,90" vale 14,9 aqui e no salvar, e um número
  // vindo de rascunho antigo não quebra. `priceVal`/`costPriceVal` acima leem
  // "14,90" como 14 e ficam só para as outras contas da tela.
  const precoParaAviso = productId
    ? (numeroOpcionalDoCampo(String(formData.price ?? "")) ?? 0)
    : 0;
  const custoParaAviso = productId
    ? (numeroOpcionalDoCampo(String(formData.costPrice ?? "")) ?? 0)
    : 0;
  const avisaPrecoDeVenda =
    !!productId &&
    precoDeVendaDigitado &&
    !priceError &&
    precoParaAviso > 0 &&
    precoParaAviso !== precoDeVendaSalvo;
  const avisosDaBarra = {
    frete: avisaMedidasPadrao
      ? "Se o frete for calculado por transportadora, peso em branco ou zero usa 0,3 kg; cada medida em branco ou zero usa 15 cm."
      : "",
    queda:
      avisaPrecoDeVenda &&
      precoDeVendaSalvo > 0 &&
      precoParaAviso < precoDeVendaSalvo / 2
        ? `Confira: o preço vai cair de ${formatCurrency(precoDeVendaSalvo)} para ${formatCurrency(precoParaAviso)}.`
        : "",
    abaixoDoCusto:
      avisaPrecoDeVenda && precoParaAviso < custoParaAviso
        ? `Confira: o preço de venda (${formatCurrency(precoParaAviso)}) está abaixo do custo (${formatCurrency(custoParaAviso)}).`
        : "",
  };
  // Indicadores de apresentação, a partir dos mesmos campos da validação.
  const preenchidos = [
    camposObrigatorios.name,
    camposObrigatorios.description,
    formData.category,
    formData.price,
    formData.stock,
  ].filter(Boolean).length;
  const variacoesAtivas = formData.variants.filter((v) => v.active).length;
  // O aviso da seção "Custo e lucro" é só do custo. O erro do "De" aparece
  // junto do campo, no básico, e entra à parte na frase "há avisos" do topo.
  const avisoDeCusto =
    costError && !costError.startsWith("Aviso") ? costError : "";
  const avisoDasMedidas = medidaComErro ? "Há medida negativa" : "";
  const avisoDosCodigos = skuError || codigoBarrasError || estoqueMinimoError;

  // O "?" do guia de fotos: mora na linha da dica quando o cartão está vazio e
  // no canto do cartão quando há fotos (nunca os dois ao mesmo tempo).
  const botaoGuiaDeFotos = (classe: string) => (
    <button
      type="button"
      onClick={() => setShowPhotoGuide((prev) => !prev)}
      aria-label="Guia de Fotos do Produto"
      title="Ajuda / Guia de Fotos"
      className={cn("min-h-11 min-w-11", classe)}
    >
      <HelpCircle className="size-5" />
    </button>
  );

  return (
    <div
      className="produto-formulario pb-admin relative h-auto min-h-full overflow-x-clip text-white lg:pb-12 xl:grid xl:grid-cols-[minmax(0,1fr)_380px] xl:items-start xl:gap-6 xl:[&>*]:col-span-2 xl:[&>.admin-acao-inline]:sticky xl:[&>.admin-acao-inline]:bottom-auto xl:[&>.admin-acao-inline]:top-24 xl:[&>.admin-acao-inline]:col-span-1 xl:[&>.admin-acao-inline]:col-start-2 xl:[&>.admin-acao-inline]:row-start-3 xl:[&>.admin-acao-inline]:!m-0 xl:[&>.admin-acao-inline]:!mr-5 xl:[&>.admin-acao-inline]:self-start xl:[&>.admin-acao-inline]:!rounded-3xl xl:[&>.admin-acao-inline]:!p-6 xl:[&>form]:col-span-1"
      onDragOver={(e) => {
        // Só ARQUIVO é tratado aqui: soltar um texto selecionado dentro de um
        // campo continua funcionando como o navegador faz.
        if (Array.from(e.dataTransfer?.types ?? []).includes("Files")) {
          e.preventDefault();
        }
      }}
      onDrop={async (e) => {
        if (!Array.from(e.dataTransfer?.types ?? []).includes("Files")) return;
        e.preventDefault();
        setIsDragging(false);
        if (isOffline) {
          toast.error("Não é possível enviar imagens offline.");
          return;
        }
        if (isImageUploading || isSubmitting || showSuccess) return;
        await processAndUploadImages(Array.from(e.dataTransfer.files || []));
      }}
    >
      {dialogoDeExcluirFoto}
      {dialogoDePrecoBaixo}
      {gerenciandoCategorias && (
        <LimiteDePedaco
          pedacos={[GerenciarCategorias]}
          aoFechar={() => setGerenciandoCategorias(false)}
        >
          <Suspense fallback={null}>
            <GerenciarCategorias
              aberta
              voltarGerenciadoPeloPai
              solicitarFechamentoRef={
                solicitarFechamentoDoGerenciadorDeCategorias
              }
              onTemAlgoParaPerder={setGerenciadorDeCategoriasMexido}
              onFechar={() => setGerenciandoCategorias(false)}
            />
          </Suspense>
        </LimiteDePedaco>
      )}

      {folhaDeCategoriaMontada !== null && (
        <LimiteDePedaco
          pedacos={[FolhaDeNovaCategoria]}
          aoFechar={() => setShowCategoryForm(false)}
        >
          <Suspense fallback={null}>
            <FolhaDeNovaCategoria
              key={aberturaDaCategoria}
              aberta={showCategoryForm}
              solicitarFechamentoRef={solicitarFechamentoDaCategoria}
              onTemAlgoParaPerder={setCategoriaMexida}
              categoriasDaLoja={dbCategories}
              adicionar={addCategory}
              atualizarIcone={updateCategory}
              aoCriada={(nome) =>
                setFormData((prev) => ({ ...prev, category: nome }))
              }
              aoFechar={() => setShowCategoryForm(false)}
            />
          </Suspense>
        </LimiteDePedaco>
      )}

      {typeof document !== "undefined" &&
        createPortal(
          <AnimatePresence>
            {showVariantForm && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                style={
                  variacaoComTeclado ? { bottom: tecladoDaVariacao } : undefined
                }
                className={cn(
                  "fixed inset-0 z-[100] flex items-center justify-center bg-black/80 p-0 backdrop-blur-sm",
                  !variacaoComTeclado && "sm:p-5",
                )}
              >
                <motion.div
                  initial={{ scale: 0.9, y: 20 }}
                  animate={{ scale: 1, y: 0 }}
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="titulo-da-variacao"
                  data-teclado-aberto={variacaoComTeclado ? "true" : undefined}
                  ref={dialogoDaVariacaoRef}
                  tabIndex={-1}
                  onKeyDown={(evento) => {
                    // O leitor é uma camada acima: só ele recebe suas teclas.
                    if (leitorAberto !== null || evento.defaultPrevented)
                      return;
                    if (evento.key === "Escape") {
                      evento.preventDefault();
                      evento.stopPropagation();
                      pedirFechamentoDaVariacao();
                    } else conterTabNoDialogo(evento, evento.currentTarget);
                  }}
                  style={
                    variacaoComTeclado
                      ? {
                          maxHeight: `calc(${alturaVisivelDaVariacao}px - 1rem)`,
                          height: "auto",
                        }
                      : undefined
                  }
                  className="produto-modal gpu-accelerated relative flex h-dvh max-h-dvh w-full max-w-lg flex-col overflow-hidden rounded-none border border-admin-border shadow-2xl sm:h-auto sm:max-h-[90dvh] sm:rounded-3xl"
                >
                  <RascunhosBufferizados.Provider
                    value={informarRascunhoDaVariacao}
                  >
                    <div
                      inert={perguntandoDescarteDaVariacao}
                      data-modal-fluxo=""
                      className="flex min-h-0 flex-1 flex-col"
                    >
                      <div className="relative z-10 flex shrink-0 items-center gap-4 border-b border-admin-border bg-admin-bg p-5 pt-[calc(1.25rem+var(--safe-area-top,0px))]">
                        <div className="flex size-12 items-center justify-center rounded-2xl border border-violet-400/20 bg-violet-400/10">
                          <Layers className="size-6 text-violet-300" />
                        </div>
                        <div>
                          <h3
                            id="titulo-da-variacao"
                            className="text-xl font-bold"
                          >
                            {editingVariant
                              ? "Editar variação"
                              : "Nova variação"}
                          </h3>
                          <p className="mt-1 text-[11px] font-bold uppercase leading-none tracking-wider text-zinc-500">
                            Variação única
                          </p>
                        </div>
                      </div>

                      <div
                        data-modal-corpo=""
                        className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4"
                      >
                        {/* O que muda nesta variação. Cada par é uma dimensão
                        (Tamanho, Cor…) que o lojista ESCOLHE tocando; "+
                        Atributo" empilha outra e as duas viram UMA combinação
                        com estoque próprio — ver `variante-composta.ts`. O que
                        é gravado segue sendo o nome e o valor em texto. */}
                        {variantFormData.pares.map((par, indice) => (
                          <div
                            key={par.chave}
                            className="rounded-[22px] border border-admin-border bg-admin-surface p-4"
                          >
                            <SeletorDeAtributo
                              modo="unico"
                              numero={indice + 1}
                              idDoNome={
                                indice === 0
                                  ? "variant-name"
                                  : `variant-name-${indice}`
                              }
                              idDoValor={
                                indice === 0
                                  ? "variant-value"
                                  : `variant-value-${indice}`
                              }
                              compacto={variantFormData.pares.length > 1}
                              titulo={
                                indice === 0 ? "O que muda" : "O que mais muda?"
                              }
                              nome={par.name}
                              onNome={(val) =>
                                atualizarParDeAtributo(indice, "name", val)
                              }
                              valor={par.value}
                              onValor={(val) =>
                                atualizarParDeAtributo(indice, "value", val)
                              }
                              sugestoes={suggestedAttributes}
                              nomesOcupados={variantFormData.pares
                                .filter((_, j) => j !== indice)
                                .map((outro) => outro.name)}
                              valoresEmUso={valoresGravadosDoAtributo(par.name)}
                              aoRemover={
                                indice > 0
                                  ? () =>
                                      setVariantFormData((p) => ({
                                        ...p,
                                        pares: p.pares.filter(
                                          (_, j) => j !== indice,
                                        ),
                                      }))
                                  : undefined
                              }
                              rotuloDoRemover={`Remover atributo ${indice + 1}`}
                            />
                          </div>
                        ))}

                        {/* Mais uma dimensão da combinação (ex: além de Cor,
                        Tamanho). A trava de um grupo por produto vale para o
                        resultado inteiro, não por par. */}
                        {tipoUnicoDasOutras ? (
                          <p
                            data-testid="outro-tipo-de-variacao"
                            className="rounded-2xl border border-admin-border bg-admin-bg/60 px-4 py-3 text-sm leading-relaxed text-zinc-400"
                          >
                            {explicacaoDeOutroTipoDeVariacao(
                              tipoUnicoDasOutras,
                              algumaVariacaoJaSalva,
                            )}
                          </p>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              setVariantFormData((p) => ({
                                ...p,
                                pares: [...p.pares, parNovo()],
                              }))
                            }
                            className="min-h-11 w-full rounded-2xl border border-dashed border-admin-border bg-admin-bg/60 px-5 py-3 text-sm font-bold text-zinc-400 transition-all hover:border-admin-border-strong hover:text-foreground active:scale-95"
                          >
                            {rotuloDoMaisUmAtributo}
                          </button>
                        )}

                        {/* Estoque e preço desta variação. */}
                        <div className="space-y-3 rounded-[22px] border border-admin-border bg-admin-surface p-4">
                          <p className="text-base font-bold text-foreground">
                            Estoque e preço
                          </p>
                          <div className="grid grid-cols-1 gap-3 min-[380px]:grid-cols-2">
                            <div className="min-w-0 space-y-1.5">
                              <label
                                htmlFor="variant-stock"
                                className="ml-1 text-xs text-zinc-400"
                              >
                                Disponível para venda
                              </label>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  aria-label="Diminuir estoque"
                                  onClick={() => somarEstoqueDaVariacao(-1)}
                                  className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-admin-raised text-foreground transition-all active:scale-95"
                                >
                                  <Minus className="size-4" />
                                </button>
                                <LocalBufferedInput
                                  id="variant-stock"
                                  name="variant-stock"
                                  aria-describedby="variant-stock-help"
                                  type="number"
                                  inputMode="numeric"
                                  value={variantFormData.stockIncrement}
                                  // O onFlush também roda só por sair do campo.
                                  onInput={() =>
                                    setVariantFormData((p) =>
                                      estoqueFoiHerdado(p)
                                        ? { ...p, [ESTOQUE_HERDADO]: false }
                                        : p,
                                    )
                                  }
                                  onFlush={(val) =>
                                    setVariantFormData((p) => ({
                                      ...p,
                                      stockIncrement: val,
                                    }))
                                  }
                                  className="w-full px-1 text-center text-base font-black transition-all focus:border-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                                />
                                <button
                                  type="button"
                                  aria-label="Aumentar estoque"
                                  onClick={() => somarEstoqueDaVariacao(1)}
                                  className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-admin-raised text-foreground transition-all active:scale-95"
                                >
                                  <Plus className="size-4" />
                                </button>
                              </div>
                              <AjudaRecolhivel
                                idDoTexto="variant-stock-help"
                                rotulo="Peças reservadas ficam de fora"
                                className="ml-1"
                              >
                                {AJUDA_DO_ESTOQUE_DISPONIVEL}
                              </AjudaRecolhivel>
                            </div>
                            <div className="min-w-0 space-y-1.5">
                              <label
                                htmlFor="variant-price"
                                className="ml-1 text-xs text-zinc-400"
                              >
                                Preço desta variação
                              </label>
                              <div className="relative flex items-center">
                                <span className="absolute left-4 text-xs font-black text-zinc-600">
                                  R$
                                </span>
                                <LocalBufferedInput
                                  id="variant-price"
                                  name="variant-price"
                                  mask="currency"
                                  decimalNaDigitacao
                                  inputMode="decimal"
                                  zeroVazio
                                  value={variantFormData.priceOverride}
                                  onFlush={(val) =>
                                    setVariantFormData((p) => ({
                                      ...p,
                                      priceOverride: val,
                                    }))
                                  }
                                  className="w-full rounded-2xl border border-admin-border bg-zinc-950 py-4 pl-10 pr-3 text-sm font-black transition-all focus:border-emerald-500/50 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                                  placeholder="Auto"
                                />
                              </div>
                            </div>
                          </div>
                          <span className="ml-1 block text-xs leading-tight text-zinc-500">
                            Em branco = preço do produto.
                            {editingVariant?.priceOverride === 0 &&
                              " Esta variação está salva a R$ 0,00 (de graça na loja): apague o campo para voltar ao preço padrão."}
                          </span>
                          {/* O 0 é gravado como preço próprio e vale no lugar do
                          preço do produto: a variação sai de graça. Só
                          avisa; não bloqueia nem muda o valor gravado. */}
                          {precoDaVariacaoEhZero(
                            variantFormData.priceOverride,
                          ) && (
                            <span
                              data-testid="aviso-variacao-de-graca"
                              className="ml-1 block text-[11px] font-bold leading-tight text-amber-400"
                            >
                              Com R$ 0,00 esta variação será vendida de graça.
                              Para usar o preço do produto, deixe o campo vazio.
                            </span>
                          )}
                        </div>

                        <button
                          id="variant-status"
                          role="switch"
                          aria-checked={variantFormData.active}
                          type="button"
                          onClick={() =>
                            setVariantFormData((p) => ({
                              ...p,
                              active: !p.active,
                            }))
                          }
                          className="flex min-h-14 w-full select-none items-center gap-3 rounded-[22px] border border-solid border-admin-border bg-admin-surface px-4 py-3 text-left transition-all active:scale-[0.99]"
                        >
                          <span className="flex-1 text-base font-bold text-foreground">
                            Aparece na loja
                          </span>
                          <span
                            className={cn(
                              "text-sm font-bold",
                              variantFormData.active
                                ? "text-emerald-400"
                                : "text-zinc-500",
                            )}
                          >
                            {variantFormData.active ? "Ativo" : "Inativo"}
                          </span>
                          <TrilhoDaChave ligada={variantFormData.active} />
                        </button>
                        {/* Foto da variação — APONTA uma das imagens do produto
                        (pedido do Gabriel, 02/09: o upload era ineficiente;
                        a imagem já foi enviada quando o produto a recebeu, a
                        variante só referencia a URL). */}
                        <div className="space-y-3 rounded-[22px] border border-admin-border bg-admin-surface p-4">
                          <p className="text-base font-bold text-foreground">
                            Foto desta variação
                          </p>
                          {formData.images.length === 0 &&
                          !variantFormData.imageUrl ? (
                            <p className="rounded-2xl border border-admin-border bg-admin-bg/60 px-4 py-3 text-[11px] font-bold leading-relaxed text-zinc-500">
                              Adicione imagens ao produto primeiro — a variante
                              aponta para uma delas em vez de enviar arquivo
                              novo.
                            </p>
                          ) : (
                            <div className="custom-scrollbar-hidden flex w-full snap-x gap-3 overflow-x-auto p-1 lg:snap-none lg:flex-wrap lg:overflow-x-visible">
                              {/* Imagem gravada na variante que não pertence mais
                              ao produto (foi removida depois): segue visível
                              para poder ser mantida ou trocada. */}
                              {variantFormData.imageUrl &&
                                !formData.images.includes(
                                  variantFormData.imageUrl,
                                ) && (
                                  <button
                                    type="button"
                                    data-testid="foto-da-variacao"
                                    aria-pressed="true"
                                    title="Imagem atual da variante — toque para remover"
                                    onClick={() =>
                                      setVariantFormData((p) => ({
                                        ...p,
                                        imageUrl: "",
                                      }))
                                    }
                                    className="relative size-16 shrink-0 snap-start overflow-hidden rounded-2xl border-2 border-solid border-foreground ring-2 ring-foreground transition-all"
                                  >
                                    <img
                                      src={variantFormData.imageUrl}
                                      alt=""
                                      className="size-full object-cover"
                                    />
                                    <span className="absolute inset-x-0 bottom-0 bg-foreground py-0.5 text-center text-[11px] font-black text-background">
                                      Atual
                                    </span>
                                  </button>
                                )}
                              {formData.images.map((url) => {
                                const selecionada =
                                  variantFormData.imageUrl === url;
                                return (
                                  <button
                                    key={url}
                                    type="button"
                                    data-testid="foto-da-variacao"
                                    aria-pressed={selecionada}
                                    title={
                                      selecionada
                                        ? "Selecionada — toque para remover"
                                        : "Usar esta imagem na variante"
                                    }
                                    onClick={() =>
                                      setVariantFormData((p) => ({
                                        ...p,
                                        imageUrl: selecionada ? "" : url,
                                      }))
                                    }
                                    className={cn(
                                      "relative size-16 shrink-0 snap-start overflow-hidden rounded-2xl border border-solid transition-all",
                                      selecionada
                                        ? "border-2 border-foreground ring-2 ring-foreground"
                                        : "border-admin-border hover:border-admin-border-strong",
                                    )}
                                  >
                                    <img
                                      src={url}
                                      alt=""
                                      className="size-full object-cover"
                                    />
                                    {selecionada && (
                                      <span className="absolute right-1 top-1 flex size-5 items-center justify-center rounded-full bg-foreground text-background">
                                        <Check
                                          data-marca="selecionado"
                                          strokeWidth={3}
                                          className="size-3.5"
                                        />
                                      </span>
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                          <span className="block text-xs leading-tight text-zinc-500">
                            Toque na foto que mostra esta variação. É uma das
                            fotos do produto — nada é enviado de novo.
                          </span>
                        </div>
                        <details className="group rounded-[22px] border border-admin-border bg-admin-surface">
                          <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-4 text-base font-bold [&::-webkit-details-marker]:hidden">
                            <span className="flex-1">Códigos e câmera</span>
                            <span className="text-sm font-normal text-zinc-500">
                              Opcional
                            </span>
                            <ChevronDown className="size-5 text-zinc-500 transition-transform group-open:rotate-180" />
                          </summary>
                          <div className="space-y-4 p-3 pt-0">
                            <div className="space-y-2">
                              <label
                                htmlFor="variant-sku"
                                className="ml-1 text-[11px] font-black uppercase tracking-widest text-zinc-500"
                              >
                                Código interno (SKU)
                              </label>
                              <LocalBufferedInput
                                id="variant-sku"
                                name="variant-sku"
                                type="text"
                                value={variantFormData.sku}
                                onFlush={(val) =>
                                  setVariantFormData((p) => ({
                                    ...p,
                                    sku: val
                                      .trim()
                                      .toUpperCase()
                                      .replace(/\s+/g, "-"),
                                  }))
                                }
                                className="w-full rounded-2xl border border-admin-border bg-zinc-950 px-5 py-4 font-mono text-sm font-bold uppercase transition-all focus:border-emerald-500/50 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                                placeholder="Ex.: COR-TAM"
                              />
                            </div>
                            {/* Código de Barras (C5.2) — a caixa da PP tem um código
                        diferente da caixa da M: cada variação leva o seu.
                        O botão "Ler com a câmera" (C5.3) usa o slot
                        reservado ao lado do input. */}
                            <div className="space-y-2">
                              <label
                                htmlFor="variant-codigo-barras"
                                className="ml-1 text-[11px] font-black uppercase tracking-widest text-zinc-500"
                              >
                                Código de barras
                              </label>
                              {/* No celular o botão desce para baixo do campo: lado a
                          lado, os 13 dígitos não cabiam (onda J). */}
                              <div className="flex flex-col gap-2 xs:flex-row">
                                <LocalBufferedInput
                                  id="variant-codigo-barras"
                                  name="variant-codigo-barras"
                                  type="text"
                                  inputMode="text"
                                  data-testid="codigo-barras-variacao"
                                  aria-invalid={
                                    variantCodigoBarrasError ? true : undefined
                                  }
                                  aria-describedby={
                                    variantCodigoBarrasError
                                      ? "variant-codigo-barras-erro"
                                      : undefined
                                  }
                                  value={variantFormData.codigoBarras}
                                  onFlush={(val) =>
                                    setVariantFormData((p) => ({
                                      ...p,
                                      codigoBarras: normalizarCodigoBarras(val),
                                    }))
                                  }
                                  onBlur={(e) =>
                                    aoSairDoCampoDeCodigoDeBarras(
                                      e.target.value,
                                      "variacao",
                                      editingVariant?.id,
                                    )
                                  }
                                  className="w-full rounded-2xl border border-admin-border bg-zinc-950 px-5 py-4 font-mono text-sm font-bold transition-all focus:border-emerald-500/50 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                                  placeholder="Ex.: 7891234567890"
                                />
                                {/* C5.3 — some sem câmera: o leitor físico USB digita
                            direto no campo acima, sem precisar deste botão. */}
                                {temCameraDisponivel() && (
                                  <button
                                    type="button"
                                    onClick={(evento) =>
                                      abrirLeitor(
                                        "variacao",
                                        evento.currentTarget,
                                      )
                                    }
                                    className="flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-2xl border border-solid border-emerald-500/20 bg-emerald-500/10 px-4 text-[11px] font-black uppercase tracking-widest text-emerald-500 transition-all hover:bg-emerald-500 hover:text-emerald-950 active:scale-95"
                                    title="Ler com a câmera"
                                  >
                                    <Camera className="size-4" />
                                    Ler com a câmera
                                  </button>
                                )}
                              </div>
                              <span className="ml-1 mt-1 block text-[11px] leading-tight text-zinc-500">
                                Opcional. É o código impresso na embalagem desta
                                variação; a tela Vender lê ele pela câmera.
                              </span>
                              {variantCodigoBarrasError && (
                                <span
                                  id="variant-codigo-barras-erro"
                                  role="alert"
                                  className="ml-1 mt-1 block text-[11px] font-bold text-red-500"
                                >
                                  {variantCodigoBarrasError}
                                </span>
                              )}
                              {!variantCodigoBarrasError &&
                                variantCodigoBarrasAvisoRede && (
                                  <span className="ml-1 mt-1 block text-[11px] font-bold text-amber-500">
                                    {variantCodigoBarrasAvisoRede}
                                  </span>
                                )}
                            </div>
                          </div>
                        </details>
                      </div>

                      <div className="relative z-10 flex shrink-0 gap-4 border-t border-admin-border bg-admin-surface p-5 pb-[calc(1.25rem+var(--safe-area-bottom,0px))]">
                        <button
                          type="button"
                          // Mesma regra do Esc/Voltar: com algo digitado,
                          // pergunta antes de jogar fora.
                          onClick={() => pedirFechamentoDaVariacao()}
                          className="min-h-14 flex-1 rounded-2xl border border-solid border-admin-border bg-admin-raised p-3 text-sm font-bold text-white"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          onClick={async (e) => {
                            e.preventDefault();
                            await handleVariantSubmit();
                          }}
                          className="min-h-14 flex-[2] rounded-2xl bg-gradient-to-b from-[#f8d658] to-[#e3ac16] p-3 text-sm font-bold text-[#211a07]"
                        >
                          Salvar variação
                        </button>
                      </div>
                    </div>
                  </RascunhosBufferizados.Provider>
                  {perguntandoDescarteDaVariacao ? (
                    <div className="absolute inset-0 z-20">
                      <PerguntaDeDescarte
                        aoContinuar={() =>
                          setPerguntandoDescarteDaVariacao(false)
                        }
                        aoDescartar={cancelarVariacao}
                      />
                    </div>
                  ) : null}
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}

      {/* Modal da grade de combinações. Ele não grava nada: efetivar entrega
          as linhas e elas entram na lista de variantes abaixo, gravadas pelo
          upsertVariants de sempre no salvar. Ele mesmo se põe no body. */}
      <ModalVarianteGrade
        aberto={showGradeForm}
        solicitarFechamentoRef={solicitarFechamentoDaGrade}
        onTemAlgoParaPerder={setGradeMexida}
        onFechar={() => setShowGradeForm(false)}
        variantesExistentes={formData.variants}
        sugestoesDeAtributo={suggestedAttributes}
        grupoUnicoEmUso={gruposDeVariacao(formData.variants).at(0) ?? null}
        skusDaLoja={skusDaLoja}
        skuBaseSugerida={skuAutomatico ? formData.sku : ""}
        precoDoProduto={precoDoProdutoTexto}
        onEfetivar={handleEfetivarGrade}
      />

      {/* O topo: a linha do título cola no alto e encolhe ao rolar (só o
          estilo muda, a altura da linha é a mesma). A conta "N de 5" e a barra
          fina ficam logo abaixo, no fluxo, e saem da tela rolando. */}
      <div
        ref={marcaDoTopo}
        aria-hidden="true"
        className="h-0 xl:absolute xl:top-0"
      />
      <header
        ref={topoRef}
        data-compacto={topoCompacto}
        className="produto-topo sticky top-0 z-30 bg-admin-bg/95 px-5 backdrop-blur-md xl:col-span-2 xl:row-start-1"
      >
        <div className="produto-topo-linha mx-auto flex max-w-3xl items-center gap-3 xl:max-w-none">
          <div className="min-w-0 flex-1 [&_h1>span>span]:not-italic [&_h1>span]:whitespace-normal [&_h1]:normal-case [&_h1]:leading-tight">
            <AdminPageHeader
              titulo={`${productId ? "Editar" : "Novo"} ${NOMES_DO_PAINEL["admin-product-form"].toLowerCase()}`}
            />
          </div>
          <AnelDoProgresso preenchidos={preenchidos} total={5} />
          <button
            type="button"
            onClick={() => setShowHelpModal(true)}
            aria-label="Como cadastrar um produto"
            title="Guia de Cadastro e Ajuda"
            className="flex size-11 min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full border border-solid border-admin-border bg-zinc-900 text-zinc-300"
          >
            <HelpCircle className="size-5" />
          </button>
        </div>
      </header>
      <div className="mx-auto max-w-3xl px-5 py-1 xl:col-span-2 xl:row-start-2 xl:mx-0 xl:max-w-none">
        <p data-testid="progresso-do-produto" className="text-xs text-zinc-400">
          {preenchidos} de 5 essenciais prontos
          {avisoDeCusto ||
          originalPriceError ||
          avisoDosCodigos ||
          avisoDasMedidas ||
          priceError ||
          stockError
            ? " · há avisos"
            : ""}
        </p>
        <div className="mt-3">
          <BarraDoProgresso preenchidos={preenchidos} total={5} />
        </div>
      </div>

      <motion.form
        variants={containerVariants}
        initial="hidden"
        animate="visible"
        onSubmit={handleSubmit}
        className="gpu-accelerated mx-auto max-w-3xl space-y-4 p-4 sm:px-5 xl:col-start-1 xl:row-start-3 xl:mx-0 xl:w-full xl:min-w-0 xl:max-w-none"
      >
        {falhouAoGuardarRascunho && (
          <div
            role="alert"
            className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200"
          >
            O navegador não guardou as últimas alterações no rascunho. Salve o
            produto antes de fechar.
          </div>
        )}
        {/* Enquanto salva ("Salvando…") e durante o "Salvo", o corpo do
            formulário fica travado: o salvar leva a cópia de quando o botão foi
            tocado e a ida para a lista ignora o que for mexido depois — campo
            digitado ou foto excluída nessa janela se perdia sem aviso. O botão
            de salvar, o cabeçalho e as camadas ficam FORA do fieldset, vivos. */}
        <RascunhosBufferizados.Provider value={informarRascunhoDoForm}>
          <fieldset
            disabled={isSubmitting || showSuccess}
            className="m-0 min-w-0 space-y-4 border-0 p-0"
          >
            {productId && (
              <AvisoDePecaSemTamanho
                produtoId={productId}
                tamanhos={tamanhosDaPeca}
                aoSomarAPeca={aoSomarAPeca}
              />
            )}
            {isOffline && (
              <div className="flex select-none items-center gap-3 rounded-2xl border border-red-500/20 bg-red-500/10 p-4 text-xs font-bold uppercase tracking-wider text-red-400 duration-300 animate-in fade-in slide-in-from-top-2">
                <AlertTriangle className="size-5 shrink-0 animate-pulse text-red-500" />
                <span>
                  Você está offline. O salvamento e alteração de produtos estão
                  temporariamente suspensos.
                </span>
              </div>
            )}
            {/* Os mesmos controles de envio, agora à vista no cartão de fotos. */}
            <section
              className="produto-fotos relative xl:space-y-4 xl:rounded-3xl xl:border xl:border-admin-border xl:p-6"
              aria-label="Fotos do produto"
            >
              <div className="group/fotos">
                <div
                  className={cn(
                    "produto-fotos-titulo flex min-h-12 items-center gap-3 pb-2 pr-14",
                    formData.images.length === 0 && "sr-only",
                  )}
                >
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-admin-border bg-admin-raised text-zinc-300">
                    <Camera className="size-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-base font-bold">
                      Fotos do Produto
                    </span>
                    <span className="mt-1 block text-xs text-zinc-400">
                      {formData.images.length
                        ? `${formData.images.length} de ${MAXIMO_DE_FOTOS_DO_PRODUTO} · Proporção ideal: 4:5`
                        : `Opcional · até ${MAXIMO_DE_FOTOS_DO_PRODUTO} fotos`}
                    </span>
                  </span>
                </div>
                <div className="w-full">
                  {formData.images.length === 0 ? (
                    <div className="produto-fotos-vazio">
                      {/* A CAPA: o quadrado grande é um botão (abre o input de
                    galeria, que fica SEM `capture`) e leva o arraste de
                    arquivos. O botão TEM texto visível ("Capa"): pôr
                    `aria-label` aqui pioraria a acessibilidade, trocando esse
                    texto pelo rótulo curto no nome acessível. O campo de
                    arquivo é irmão dele, escondido: `display:none` não recebe
                    foco. */}
                      <button
                        type="button"
                        disabled={isSubmitting || isImageUploading}
                        onClick={() =>
                          abrirEscolhaDeFoto("product-image-upload")
                        }
                        onDragOver={(e) => {
                          e.preventDefault();
                          setIsDragging(true);
                        }}
                        onDragLeave={() => setIsDragging(false)}
                        className={cn(
                          "produto-fotos-envio relative flex cursor-pointer select-none flex-col items-center justify-center gap-1 overflow-hidden transition-all",
                          isDragging
                            ? "border-emerald-500 bg-emerald-500/10"
                            : "border-admin-border bg-zinc-900/30 hover:bg-emerald-500/5 hover:border-emerald-500/30",
                          (isSubmitting || isImageUploading) &&
                            "opacity-40 pointer-events-none",
                        )}
                      >
                        <span className="sr-only">
                          Adicionar fotos do produto.{" "}
                        </span>
                        <Plus aria-hidden="true" className="size-7" />
                        <span className="text-sm font-medium">
                          {isDragging ? "Solte aqui" : "Capa"}
                        </span>
                      </button>
                      <input
                        id="product-image-upload"
                        name="product-images"
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={handleImageUpload}
                        className="hidden"
                        disabled={isSubmitting || isImageUploading}
                      />
                      {/* Só o contorno de onde as próximas fotos vão aparecer. */}
                      <div
                        className="produto-fotos-miniaturas"
                        aria-hidden="true"
                      >
                        <span />
                        <span />
                        <span />
                      </div>
                      <div className="produto-fotos-dica">
                        <p className="min-w-0 flex-1 text-[11px] text-zinc-400">
                          Até 10 · a primeira é a capa
                        </p>
                        {botaoGuiaDeFotos(
                          "-mx-1.5 -my-3.5 flex size-11 shrink-0 items-center justify-center rounded-full text-zinc-400",
                        )}
                      </div>
                      <div className="produto-fotos-botoes">
                        {/* C5.3 — "Tirar foto": um SEGUNDO input, com `capture`,
                    fora do botão da capa. O input de galeria fica SEM
                    `capture` de propósito — com `capture` o celular deixa de
                    oferecer a galeria e só abre a câmera. Os dois chamam o
                    MESMO `handleImageUpload`: a origem do arquivo (câmera ou
                    galeria) não muda o que a tela faz com ele. */}
                        <button
                          type="button"
                          disabled={isSubmitting || isImageUploading}
                          onClick={() =>
                            abrirEscolhaDeFoto("product-image-capture")
                          }
                          className={cn(
                            "produto-fotos-camera flex min-h-11 min-w-0 flex-1 cursor-pointer items-center justify-center whitespace-nowrap rounded-full px-3 text-[13px] font-bold transition-all",
                            (isSubmitting || isImageUploading) &&
                              "opacity-40 pointer-events-none",
                          )}
                        >
                          Tirar foto
                        </button>
                        <input
                          id="product-image-capture"
                          name="product-image-capture"
                          type="file"
                          accept="image/*"
                          capture="environment"
                          onChange={handleImageUpload}
                          className="hidden"
                          disabled={isSubmitting || isImageUploading}
                        />
                        <button
                          type="button"
                          disabled={isSubmitting || isImageUploading}
                          onClick={() =>
                            abrirEscolhaDeFoto("product-image-upload")
                          }
                          className={cn(
                            "produto-fotos-galeria flex min-h-11 min-w-0 flex-1 cursor-pointer items-center justify-center rounded-full border border-solid border-admin-border-strong px-3 text-[13px] font-bold",
                            (isSubmitting || isImageUploading) &&
                              "opacity-40 pointer-events-none",
                          )}
                        >
                          Galeria
                        </button>
                      </div>
                      <p
                        data-testid="dica-de-varias-fotos"
                        className="col-span-2 mt-1 text-[11px] leading-relaxed text-zinc-400"
                      >
                        {dicaDeVariasFotos('na "Galeria"')}
                      </p>
                    </div>
                  ) : (
                    <div className="produto-fotos-cheio">
                      {/* A foto EM FOCO, grande, com as ações DELA ao lado. A
                      primeira é a principal (capa da vitrine); tocar numa
                      miniatura da faixa abaixo muda a foto em foco. */}
                      <div
                        ref={fotoEmFocoRef}
                        role="group"
                        aria-label={`Foto ${indiceEmFoco + 1} de ${formData.images.length}`}
                        data-testid="foto-em-foco"
                        data-foto-principal={
                          indiceEmFoco === 0 ? "" : undefined
                        }
                        className="produto-foto-foco"
                      >
                        {(() => {
                          const foto = galeriaAtual.itens.at(indiceEmFoco);
                          if (!foto) return null;
                          const image = foto.url;
                          const alvo = { ...foto, lote: galeriaAtual.lote };
                          const meta = imageMetadata[image];
                          const isCover = indiceEmFoco === 0;
                          return (
                            <>
                              <React.Fragment key={`${foto.id}:${image}`}>
                                <div className="produto-foto-foco-coluna">
                                  <div className="produto-foto-foco-imagem">
                                    {meta?.status === "erro" ? (
                                      <div
                                        role="img"
                                        aria-label="Foto indisponível"
                                        className="flex size-full items-center justify-center bg-zinc-100 text-zinc-600"
                                      >
                                        <ImageIcon
                                          className="size-6"
                                          aria-hidden="true"
                                        />
                                      </div>
                                    ) : (
                                      <img
                                        src={image}
                                        alt=""
                                        onError={() =>
                                          setImageMetadata((prev) => ({
                                            ...prev,
                                            [image]: {
                                              width: 0,
                                              height: 0,
                                              status: "erro",
                                            },
                                          }))
                                        }
                                      />
                                    )}
                                    <div
                                      data-tema-fixo=""
                                      className="produto-foto-selo text-[11px] font-bold"
                                    >
                                      {isCover
                                        ? "Principal"
                                        : `Foto ${indiceEmFoco + 1}`}
                                    </div>
                                  </div>
                                  {meta?.status === "erro" && (
                                    <>
                                      <p className="mt-2 text-xs text-zinc-400">
                                        Não foi possível carregar esta foto
                                      </p>
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="lg"
                                        onClick={() => avaliarFoto(image)}
                                      >
                                        Tentar de novo
                                      </Button>
                                    </>
                                  )}
                                  {meta &&
                                    meta.status !== "loading" &&
                                    meta.status !== "erro" && (
                                      <p
                                        className={`mt-2 text-xs ${meta.status === "warning_res" ? "text-orange-300" : "text-zinc-400"}`}
                                      >
                                        {meta.status === "excellent"
                                          ? "Excelente!"
                                          : meta.status === "warning_aspect"
                                            ? "Pronta para publicar. Se quiser enquadrar melhor, use Ajustar e Cortar."
                                            : meta.status === "warning_res"
                                              ? "Resolução baixa."
                                              : "Boa qualidade."}
                                        <span className="block text-[11px] text-zinc-400">
                                          {meta.width} × {meta.height} px
                                        </span>
                                      </p>
                                    )}
                                </div>
                                <div className="produto-foto-foco-acoes">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (!acaoDeFotoLiberada(false)) return;
                                      openAdjuster(foto);
                                    }}
                                    disabled={
                                      isImageUploading ||
                                      isSubmitting ||
                                      showSuccess
                                    }
                                    className="flex min-h-11 w-full items-center gap-1.5 whitespace-nowrap rounded-xl border border-solid border-admin-border bg-admin-raised px-2.5 text-xs font-bold text-zinc-200 disabled:opacity-40"
                                    title="Ajustar e Cortar"
                                  >
                                    <Scissors className="size-4 shrink-0" />
                                    Ajustar e Cortar
                                  </button>
                                  {/* "Excluir" fica SEMPRE no mesmo lugar: "Tornar
                                principal" (que some quando a foto é a capa)
                                vem depois dele. Se viesse antes, o Excluir
                                subiria para baixo do dedo no momento em que
                                a foto vira capa. */}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (!acaoDeFotoLiberada(true)) return;
                                      removeImage(alvo);
                                    }}
                                    disabled={
                                      isImageUploading ||
                                      isSubmitting ||
                                      showSuccess
                                    }
                                    className="flex min-h-11 w-full items-center gap-1.5 rounded-xl bg-rose-400/10 px-2.5 text-xs font-bold text-rose-300 disabled:opacity-40"
                                    title="Excluir"
                                  >
                                    <Trash2 className="size-4 shrink-0" />
                                    Excluir
                                  </button>
                                  {!isCover && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (!acaoDeFotoLiberada(true)) return;
                                        tornarPrincipal(indiceEmFoco, alvo);
                                      }}
                                      disabled={
                                        isImageUploading || isSubmitting
                                      }
                                      aria-label={`Tornar principal: foto ${indiceEmFoco + 1} de ${formData.images.length}`}
                                      className="min-h-11 w-full rounded-xl border border-solid border-admin-border px-2.5 text-xs font-bold text-zinc-200 disabled:opacity-40"
                                    >
                                      Tornar principal
                                    </button>
                                  )}
                                </div>
                              </React.Fragment>
                            </>
                          );
                        })()}
                      </div>
                      {/* A faixa de miniaturas (50 px): uma por foto, na ordem; a
                      que está em foco fica marcada. Rola de lado quando as
                      fotos não cabem. */}
                      <div
                        ref={faixaDeFotosRef}
                        role="group"
                        aria-label="Galeria de fotos do produto"
                        className="produto-fotos-faixa"
                      >
                        {galeriaAtual.itens.map((foto, index) => (
                          <button
                            key={foto.id}
                            type="button"
                            aria-pressed={index === indiceEmFoco}
                            aria-label={`Ver foto ${index + 1} de ${formData.images.length}${index === 0 ? " (principal)" : ""}`}
                            onClick={() =>
                              setFotoEmFoco({
                                id: foto.id,
                                lote: galeriaAtual.lote,
                              })
                            }
                          >
                            <img src={foto.url} alt="" />
                          </button>
                        ))}
                        {isUploadingImages && (
                          <div role="status" className="produto-fotos-enviando">
                            <Loader2 className="size-5 animate-spin text-emerald-400" />
                            <span>
                              {imageUploadStep === "compressing"
                                ? "Comprimindo..."
                                : "Enviando..."}
                            </span>
                          </div>
                        )}
                      </div>

                      {faixaRola && (
                        <span className="mt-1 flex select-none items-center gap-1.5 text-[11px] font-bold text-zinc-500">
                          ↔ Deslize para o lado para ver mais fotos
                        </span>
                      )}
                    </div>
                  )}
                  {isUploadingImages && (
                    <button
                      type="button"
                      onClick={() => cancelarEnvioRef.current?.()}
                      className="mt-2 min-h-11 rounded-xl border border-solid border-admin-border px-3 text-sm font-bold text-white"
                    >
                      Cancelar envio
                    </button>
                  )}
                  {fotosComFalha.length > 0 && (
                    <ul
                      data-testid="fotos-com-falha"
                      className="mt-3 space-y-2"
                    >
                      {fotosComFalha.map((falha) => (
                        <li
                          key={falha.id}
                          className="flex flex-col gap-2 rounded-xl border border-red-500/20 bg-red-500/10 p-3 text-xs font-bold text-red-300 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <span className="min-w-0">
                            A foto "{falha.file.name}" {falha.motivo}. Ela não
                            vai no produto — tente de novo, remova, ou publique
                            sem ela.
                          </span>
                          <span className="flex shrink-0 gap-2">
                            <button
                              type="button"
                              onClick={() => void tentarFotoDeNovo(falha.id)}
                              disabled={isImageUploading || isOffline}
                              className="min-h-11 rounded-xl border border-solid border-admin-border bg-admin-raised px-3 py-2 text-[11px] font-bold text-white disabled:opacity-40"
                            >
                              Tentar de novo
                            </button>
                            <button
                              type="button"
                              onClick={() => descartarFotoComFalha(falha.id)}
                              className="min-h-11 rounded-lg border border-solid border-admin-border px-3 py-1.5 text-[11px] font-black uppercase tracking-wider text-zinc-300"
                            >
                              Remover
                            </button>
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                {formData.images.length > 0 && (
                  <div
                    data-produto-envio-cheio=""
                    className="flex items-center gap-2"
                  >
                    {/* C5.3 — "Tirar foto": SEGUNDO input, com `capture`, para
                    não tirar a galeria do celular do input de cima (ver
                    comentário completo no estado vazio, abaixo). */}
                    <button
                      type="button"
                      disabled={isSubmitting || isImageUploading}
                      onClick={() =>
                        abrirEscolhaDeFoto("product-image-capture")
                      }
                      className={cn(
                        "produto-fotos-camera flex min-h-11 w-full min-w-0 cursor-pointer items-center justify-center gap-2 rounded-full px-3 text-[13px] font-bold",
                        (isSubmitting || isImageUploading) &&
                          "opacity-40 pointer-events-none",
                      )}
                      title="Tirar Foto"
                    >
                      <Camera className="size-5" /> Tirar foto
                    </button>
                    <input
                      id="product-image-capture"
                      name="product-image-capture"
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={handleImageUpload}
                      className="hidden"
                      disabled={isSubmitting || isImageUploading}
                    />
                    <button
                      type="button"
                      disabled={isSubmitting || isImageUploading}
                      onClick={() => abrirEscolhaDeFoto("product-image-upload")}
                      className={cn(
                        "produto-fotos-galeria flex min-h-11 w-full min-w-0 cursor-pointer items-center justify-center gap-2 rounded-full border border-solid border-admin-border-strong px-3 text-[13px] font-bold",
                        (isSubmitting || isImageUploading) &&
                          "opacity-40 pointer-events-none",
                      )}
                      title="Adicionar Mais Imagens"
                    >
                      <Plus className="size-5" /> Mais fotos
                    </button>
                    <input
                      id="product-image-upload"
                      name="product-images"
                      type="file"
                      accept="image/*"
                      multiple
                      onChange={handleImageUpload}
                      className="hidden"
                      disabled={isSubmitting || isImageUploading}
                    />
                  </div>
                )}
                {formData.images.length > 0 && (
                  <>
                    <p className="mt-3 text-[11px] text-zinc-400">
                      Máx. {MAXIMO_DE_FOTOS_DO_PRODUTO} fotos · 12 MB cada. A
                      ordem não muda por arraste.
                    </p>
                    <p
                      data-testid="dica-de-varias-fotos"
                      className="mt-1 text-[11px] text-zinc-400"
                    >
                      {dicaDeVariasFotos('em "Mais fotos"')}
                    </p>
                  </>
                )}
              </div>
              {formData.images.length > 0 &&
                botaoGuiaDeFotos(
                  "absolute right-2 top-2 flex size-11 items-center justify-center rounded-full text-zinc-400",
                )}
            </section>

            {/* Guide Section */}
            <AnimatePresence>
              {showPhotoGuide && (
                <AdminHelpModal
                  isOpen={true}
                  onClose={() => setShowPhotoGuide(false)}
                  title="Guia de Fotos do Produto"
                  icon={Camera}
                >
                  <div className="space-y-4 rounded-2xl border border-admin-border bg-zinc-950/40 p-5">
                    <p className="text-[11px] font-medium leading-relaxed text-zinc-400">
                      Imagens de alta qualidade aumentam a conversão de vendas.
                      Siga as orientações recomendadas:
                    </p>
                    <ul className="list-disc space-y-2 pl-4 text-[11px] font-medium text-zinc-500">
                      <li>
                        <b className="text-zinc-350">Proporção 4:5 (Card):</b>{" "}
                        Essencial para que os produtos caibam no card da vitrine
                        sem cortes laterais automáticos. Use o enquadramento
                        "Vitrine".
                      </li>
                      <li>
                        <b className="text-zinc-350">
                          Proporção 1:1 (Detalhe):
                        </b>{" "}
                        Ideal para a galeria interna do produto. Mantém a
                        consistência visual em carrosséis.
                      </li>
                      <li>
                        <b className="text-zinc-350">Resolução Recomendada:</b>{" "}
                        Imagens com pelo menos 800px a 1200px de altura garantem
                        nitidez no zoom.
                      </li>
                      <li>
                        <b className="text-zinc-350">Fundo e Contraste:</b>{" "}
                        Fundos neutros (branco/cinza) e produtos bem iluminados
                        destacam os detalhes e transmitem profissionalismo.
                      </li>
                    </ul>
                    <div className="flex items-center justify-between gap-3 border-t border-admin-border pt-3 text-[11px] font-black uppercase tracking-wider text-emerald-400">
                      <span>Proporção ideal: 4:5 ou 1:1</span>
                      <span>Res: &gt; 800px</span>
                    </div>
                  </div>
                </AdminHelpModal>
              )}
            </AnimatePresence>

            {/* Content Section */}
            <section className="produto-dados space-y-2 xl:space-y-4 xl:rounded-3xl xl:border xl:border-admin-border xl:p-6">
              <div className="flex items-center gap-3">
                <h2 className="produto-rotulo-secao">Essencial</h2>
                <button
                  type="button"
                  onClick={() => toggleHelp("productData")}
                  className="-my-3 ml-auto flex min-h-11 min-w-11 shrink-0 touch-manipulation select-none items-center justify-center rounded-full text-zinc-300 active:scale-95"
                  title="Ajuda / Guia de Dados do Produto"
                  aria-label="Guia de Cadastro e Informações"
                >
                  {/* O botão é a área de toque de 44px; o círculo de 32px é só o desenho. */}
                  <span
                    aria-hidden="true"
                    className={cn(
                      "flex size-8 items-center justify-center rounded-full border text-xs font-black transition-all",
                      expandedHelp.productData
                        ? "bg-blue-500 border-blue-400 text-blue-950 shadow-md shadow-blue-500/10 scale-110"
                        : "bg-zinc-950/50 border-admin-border text-zinc-400",
                    )}
                  >
                    ?
                  </span>
                </button>
              </div>

              {/* Data Guide Section */}
              <AnimatePresence>
                {expandedHelp.productData && (
                  <AdminHelpModal
                    isOpen={true}
                    onClose={() => toggleHelp("productData")}
                    title="Guia de Cadastro e Informações"
                    icon={Info}
                  >
                    <div className="space-y-4 rounded-2xl border border-admin-border bg-zinc-950/40 p-5">
                      <p className="text-[11px] font-medium leading-relaxed text-zinc-400">
                        O preenchimento correto dos dados melhora a indexação do
                        produto e facilita a decisão do cliente.
                      </p>
                      <ul className="list-none space-y-3 pl-0 text-[11px] font-medium text-zinc-500">
                        <li className="flex items-start gap-2.5">
                          <div className="mt-1.5 size-1.5 shrink-0 rounded-full bg-blue-500" />
                          <span>
                            <b className="text-zinc-300">Nome do Produto:</b>{" "}
                            Seja claro, indicando o tipo do item, a marca e a
                            característica principal (ex:{" "}
                            <i>Camiseta Algodão Egípcio Slim - Preta</i>). Evite
                            excesso de adjetivos promocionais.
                          </span>
                        </li>
                        <li className="flex items-start gap-2.5">
                          <div className="mt-1.5 size-1.5 shrink-0 rounded-full bg-blue-500" />
                          <span>
                            <b className="text-zinc-350">
                              Descrição Detalhada:
                            </b>{" "}
                            Informe materiais, dimensões, tabelas de medidas,
                            garantia e cuidados de conservação. Uma boa
                            descrição reduz as dúvidas no WhatsApp e diminui
                            devoluções.
                          </span>
                        </li>
                        <li className="flex items-start gap-2.5">
                          <div className="mt-1.5 size-1.5 shrink-0 rounded-full bg-blue-500" />
                          <span>
                            <b className="text-zinc-350">Categoria:</b>{" "}
                            Classifique adequadamente para que o produto seja
                            filtrado na vitrine da loja e apareça nas categorias
                            corretas do catálogo.
                          </span>
                        </li>
                        <li className="flex items-start gap-2.5">
                          <div className="mt-1.5 size-1.5 shrink-0 rounded-full bg-blue-500" />
                          <span>
                            <b className="text-zinc-350">Código interno:</b>{" "}
                            Referência sua, livre de repetir — útil para
                            controle e identificação ágil (fica em Códigos e
                            câmera). Quem precisa ser único é o código interno
                            de cada variação.
                          </span>
                        </li>
                        <li className="flex items-start gap-2.5">
                          <div className="mt-1.5 size-1.5 shrink-0 rounded-full bg-blue-500" />
                          <span>
                            <b className="text-zinc-350">Código de Barras:</b>{" "}
                            Opcional — é o código impresso na EMBALAGEM física
                            (o dos produtos de mercado ou o do seu fornecedor),
                            diferente do código interno (que é uso interno seu).
                            Precisa ser único no catálogo inteiro: o mesmo
                            código não pode estar em outro produto ou variação.
                            É o que a tela Vender lê no balcão. Se o produto tem
                            variações, cadastre o código em CADA variação — a
                            caixa da PP é diferente da caixa da M.
                          </span>
                        </li>
                        <li className="flex items-start gap-2.5">
                          <div className="mt-1.5 size-1.5 shrink-0 rounded-full bg-blue-500" />
                          <span>
                            <b className="text-zinc-350">
                              Disponível para venda:
                            </b>{" "}
                            {AJUDA_DO_ESTOQUE_DISPONIVEL} Com qualquer variação
                            ativa, o estoque do produto passa a ser a SOMA das
                            variações ativas e este campo fica travado.
                          </span>
                        </li>
                        <li className="flex items-start gap-2.5">
                          <div className="mt-1.5 size-1.5 shrink-0 rounded-full bg-blue-500" />
                          <span>
                            <b className="text-zinc-350">Em promoção:</b> Ligue
                            para mostrar na loja o preço de antes, riscado, ao
                            lado do preço de venda (ex: de R$ 100,00 por R$
                            79,90). A loja também mostra o desconto em
                            porcentagem. A prévia logo abaixo mostra como o
                            cliente vai ver.
                          </span>
                        </li>
                      </ul>
                    </div>
                  </AdminHelpModal>
                )}
              </AnimatePresence>

              <div
                data-produto-campos=""
                className="grid grid-cols-2 gap-3 xl:gap-4"
              >
                <div className="produto-campo col-span-2 space-y-1">
                  <label
                    htmlFor="product-name"
                    className="ml-1 text-[11px] font-black uppercase tracking-widest text-zinc-500"
                  >
                    Nome do Produto *
                  </label>
                  <LocalBufferedInput
                    id="product-name"
                    name="product-name"
                    type="text"
                    maxLength={LIMITE_DO_NOME_DO_PRODUTO}
                    value={formData.name}
                    onFlush={(val) =>
                      setFormData((prev) => ({ ...prev, name: val }))
                    }
                    placeholder="Ex.: Camiseta básica preta"
                    className="w-full rounded-xl border border-admin-border bg-zinc-950/50 px-4 py-3 text-sm font-black text-white transition-all placeholder:text-zinc-800 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 sm:rounded-2xl sm:px-6 sm:py-5 sm:text-base"
                  />
                </div>

                <div className="produto-campo col-span-2 space-y-1">
                  <label
                    htmlFor="product-description"
                    className="ml-1 text-[11px] font-black uppercase tracking-widest text-zinc-500"
                  >
                    Descrição do Produto *
                  </label>
                  <LocalBufferedTextarea
                    id="product-description"
                    name="product-description"
                    maxLength={LIMITE_DA_DESCRICAO_DO_PRODUTO}
                    value={formData.description}
                    onFlush={(val) =>
                      setFormData((prev) => ({ ...prev, description: val }))
                    }
                    placeholder="Conte como é o produto..."
                    rows={3}
                    className="w-full resize-none rounded-2xl border border-admin-border bg-zinc-950/50 px-4 py-3.5 text-sm font-medium leading-relaxed text-zinc-300 transition-all placeholder:text-zinc-800 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 sm:rounded-3xl sm:px-6 sm:py-5"
                  />
                </div>

                {/* Galeria de categorias: só as que aparecem na loja (as escondidas
                saem da escolha; o produto que já tem uma delas continua com o
                nome à vista). Contrato no comentário de `CampoDeCategoria`. */}
                <CampoDeCategoria
                  valor={formData.category || ""}
                  nomes={dbCategories
                    .filter((c) => c.isActive !== false)
                    .map((c) => ({
                      id: c.id,
                      nome: c.name,
                      icone: c.icone,
                      iconeForma: c.iconeForma,
                    }))}
                  aoEscolher={(nome) =>
                    setFormData((prev) => ({ ...prev, category: nome }))
                  }
                  aberta={escolhendoCategoria}
                  aoMudarAberta={setEscolhendoCategoria}
                  aoCriar={() => setShowCategoryForm(true)}
                  aoGerenciar={() => setGerenciandoCategorias(true)}
                  categoriaDoRascunhoQueSumiu={categoriaDoRascunhoSumiu}
                />

                {/* Preço de venda: sobe da antiga "Precificação" para o básico —
                é o que toda lojista preenche. Só mudou de lugar no JSX; o
                estado, o `id` e a validação (`priceError`) são os de sempre. */}
                <div className="produto-campo space-y-1 max-[480px]:col-span-2">
                  <label
                    htmlFor="product-sale-price"
                    className="ml-1 block cursor-pointer text-[11px] font-black uppercase tracking-widest text-zinc-500"
                  >
                    Preço de Venda *
                  </label>
                  <div className="group relative">
                    <span className="absolute left-0 top-1/2 -translate-y-1/2 text-sm text-zinc-300">
                      R$
                    </span>
                    <LocalBufferedInput
                      id="product-sale-price"
                      placeholder="0,00"
                      aria-invalid={!!priceError}
                      aria-describedby={
                        priceError ? "product-price-error" : undefined
                      }
                      name="price"
                      mask="currency"
                      decimalNaDigitacao
                      permiteNegativo
                      inputMode="decimal"
                      value={formData.price}
                      onInput={() => setPrecoDeVendaDigitado(true)}
                      onFlush={(val) => {
                        // Sair do campo sem mexer também chama o onFlush: só
                        // um valor DIFERENTE tira a frase "veio da grade".
                        if (val !== formData.price) setPrecoVeioDaGrade(false);
                        setFormData((prev) => ({ ...prev, price: val }));
                      }}
                      className="w-full rounded-xl border border-emerald-500/20 bg-zinc-950 py-3 pl-11 pr-4 text-base font-black tabular-nums text-emerald-500 shadow-inner transition-all focus:outline-none focus:ring-4 focus:ring-emerald-500/10 sm:rounded-2xl sm:py-5 sm:pl-14 sm:pr-6 sm:text-lg"
                    />
                  </div>
                  {priceError && (
                    <span
                      id="product-price-error"
                      className="ml-1 mt-1 block text-[11px] font-bold text-red-500"
                    >
                      {priceError}
                    </span>
                  )}
                  {!priceError &&
                    precoVeioDaGrade &&
                    precoDoProdutoTexto.trim() !== "" &&
                    formData.variants.length > 0 && (
                      <span
                        data-testid="preco-veio-da-grade"
                        className="ml-1 mt-1 block text-[11px] font-bold text-emerald-500"
                      >
                        Este preço veio da grade — as variações sem preço
                        próprio usam ele.
                      </span>
                    )}
                  {!priceError &&
                    precoDoProdutoTexto.trim() === "" &&
                    formData.variants.some((v) => v.priceOverride == null) && (
                      <DicaExpansivel
                        testId="preco-das-variacoes-sem-preco"
                        rotulo="Variações sem preço usam este"
                      >
                        As variações sem preço usam este.
                      </DicaExpansivel>
                    )}
                  {/* As variações que não acompanham o preço novo (sócio,
                  28/11/2026). Mesmo tom do aviso da promoção logo abaixo. */}
                  {!priceError &&
                    (avisoDoPrecoDasVariacoes || presasJaSeguem) && (
                      <div
                        role="status"
                        data-testid="aviso-variacoes-nao-seguem-o-preco"
                        className="ml-1 mt-1 space-y-1.5"
                      >
                        {avisoDoPrecoDasVariacoes &&
                          avisoDoPrecoDasVariacoes.presas.length > 0 && (
                            <p className="block break-words text-[11px] font-bold leading-tight text-amber-400">
                              {juntarNomes(
                                avisoDoPrecoDasVariacoes.presas.map(
                                  (v) => v.value,
                                ),
                              )}{" "}
                              {avisoDoPrecoDasVariacoes.presas.length === 1
                                ? "está"
                                : "estão"}{" "}
                              com preço próprio de{" "}
                              {formatCurrency(
                                avisoDoPrecoDasVariacoes.precoAntigo,
                              )}{" "}
                              e não{" "}
                              {avisoDoPrecoDasVariacoes.presas.length === 1
                                ? "vai"
                                : "vão"}{" "}
                              mudar para{" "}
                              {formatCurrency(
                                avisoDoPrecoDasVariacoes.precoNovo,
                              )}
                              .
                            </p>
                          )}
                        {avisoDoPrecoDasVariacoes &&
                          avisoDoPrecoDasVariacoes.diferentes.length > 0 && (
                            <p className="block break-words text-[11px] font-bold leading-tight text-zinc-400">
                              {juntarNomes(
                                avisoDoPrecoDasVariacoes.diferentes.map(
                                  (v) =>
                                    `${v.value} (${formatCurrency(v.priceOverride ?? 0)})`,
                                ),
                              )}{" "}
                              {avisoDoPrecoDasVariacoes.diferentes.length === 1
                                ? "tem preço próprio e continua como está."
                                : "têm preço próprio e continuam como estão."}
                            </p>
                          )}
                        {(presasJaSeguem ||
                          (avisoDoPrecoDasVariacoes?.presas.length ?? 0) >
                            0) && (
                          <button
                            type="button"
                            data-testid="seguir-o-preco-do-produto"
                            // `aria-disabled`, não `disabled`: o botão tocado
                            // vira o "Pronto" e o foco do teclado fica nele (o
                            // `role="status"` lê o texto novo). O toque de novo
                            // não faz nada: não sobra variação presa.
                            aria-disabled={presasJaSeguem || undefined}
                            onClick={seguirOPrecoDoProduto}
                            className={cn(
                              "min-h-11 max-w-full rounded-xl border border-solid border-admin-border bg-admin-raised px-3 py-2 text-left text-[11px] font-bold text-white",
                              presasJaSeguem &&
                                "border-emerald-500/30 text-emerald-400",
                            )}
                          >
                            {presasJaSeguem
                              ? "Pronto, salve para valer"
                              : `Mudar ${
                                  avisoDoPrecoDasVariacoes?.presas.length === 1
                                    ? "esse"
                                    : `esses ${avisoDoPrecoDasVariacoes?.presas.length ?? 0}`
                                } para ${formatCurrency(
                                  avisoDoPrecoDasVariacoes?.precoNovo ?? 0,
                                )}`}
                          </button>
                        )}
                      </div>
                    )}
                </div>

                <div className="produto-campo space-y-1 max-[480px]:col-span-2">
                  <label
                    htmlFor="product-stock"
                    className="ml-1 block cursor-pointer text-[11px] font-black uppercase tracking-widest text-zinc-500"
                  >
                    Disponível para venda *
                  </label>
                  <div className="group relative">
                    <LocalBufferedInput
                      id="product-stock"
                      placeholder="Ex.: 24"
                      aria-invalid={!!stockError}
                      aria-describedby={
                        hasActiveVariants
                          ? "product-stock-info"
                          : stockError
                            ? "product-stock-error product-stock-help"
                            : "product-stock-help"
                      }
                      name="stock"
                      type="number"
                      inputMode="numeric"
                      min="0"
                      value={formData.stock}
                      onFlush={(val) =>
                        setFormData((prev) => ({ ...prev, stock: val }))
                      }
                      disabled={hasActiveVariants}
                      className="w-full rounded-xl border border-admin-border bg-zinc-950/50 px-4 py-3 text-sm font-black tabular-nums text-white transition-all focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:cursor-not-allowed disabled:text-zinc-400 disabled:opacity-50 sm:rounded-2xl sm:px-6 sm:py-5"
                    />
                    <div className="pointer-events-none absolute right-0 top-1/2 -translate-y-1/2 text-zinc-400">
                      <Package className="size-5" />
                    </div>
                  </div>
                  {!hasActiveVariants && (
                    // LOTE-783: recolhida numa linha; o `aria-describedby` do
                    // campo continua lendo o texto mesmo fechado.
                    <AjudaRecolhivel
                      idDoTexto="product-stock-help"
                      rotulo="Peças reservadas ficam de fora"
                      className="ml-1"
                    >
                      {AJUDA_DO_ESTOQUE_DISPONIVEL}
                    </AjudaRecolhivel>
                  )}
                  {hasActiveVariants ? (
                    <DicaExpansivel
                      idDoTexto="product-stock-info"
                      rotulo={`Estoque vem das variações · ${formData.stock} un`}
                    >
                      O estoque deste produto é a soma das variações ativas (
                      {formData.stock} un). Para mudar a quantidade, edite o
                      estoque de cada variação.
                    </DicaExpansivel>
                  ) : (
                    stockError && (
                      <span
                        id="product-stock-error"
                        className="ml-1 mt-1 block text-[11px] font-bold text-red-500"
                      >
                        {stockError}
                      </span>
                    )
                  )}
                  {avisoDeEstoqueSemVariacao && (
                    <p
                      role="status"
                      className="ml-1 text-[11px] font-medium text-amber-300"
                    >
                      {avisoDeEstoqueSemVariacao}
                    </p>
                  )}
                  {hasActiveVariants && stockError && (
                    <span
                      id="product-stock-error"
                      role="alert"
                      className="ml-1 mt-1 block text-[11px] font-bold text-red-500"
                    >
                      {stockError}
                    </span>
                  )}
                </div>

                {/* Promoção (De/Por): a única parte do preço que o CLIENTE vê, por
                isso mora aqui, junto do Preço de venda, e não no cartão
                privado "Custo e lucro". Este bloco ocupa a linha inteira
                logo abaixo do Preço e do Estoque. O
                estado (`isPromoActive`), o `id` e a validação
                (`originalPriceError`) são os de sempre: só mudou de lugar. */}
                <h2 className="produto-rotulo-secao col-span-2 -mb-1 mt-3">
                  Promoção
                </h2>
                <div className="col-span-2 space-y-3">
                  <label
                    htmlFor="product-promo-active"
                    className="flex min-h-11 cursor-pointer select-none items-center justify-between gap-3 rounded-xl border border-admin-border bg-zinc-900/40 p-2.5 transition-all hover:border-emerald-500/10 sm:rounded-2xl sm:p-3.5"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <span className="block text-sm font-bold text-white">
                        Em promoção
                      </span>
                      <span className="block text-[11px] font-medium text-zinc-500">
                        Mostra na loja o preço de antes, riscado
                      </span>
                    </div>
                    <input
                      id="product-promo-active"
                      name="isPromoActive"
                      type="checkbox"
                      aria-label="Produto em Promoção"
                      checked={isPromoActive}
                      onChange={(e) => {
                        setIsPromoActive(e.target.checked);
                        if (!e.target.checked) {
                          setFormData((prev) => ({
                            ...prev,
                            originalPrice: "",
                          }));
                        }
                      }}
                      className={CHAVE_DO_PAINEL}
                    />
                  </label>

                  {productId &&
                    !isPromoActive &&
                    Number(initialData.originalPrice) >
                      Number(initialData.price) &&
                    priceVal > 0 &&
                    priceVal < Number(initialData.originalPrice) && (
                      <p
                        role="status"
                        className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[11px] font-medium leading-relaxed text-amber-200/80"
                      >
                        Desligar a promoção só tira o preço riscado. O preço de
                        venda continua {formatCurrency(priceVal)}. Para voltar
                        ao preço de antes, ponha{" "}
                        {formatCurrency(Number(initialData.originalPrice))} no
                        preço de venda
                        {formData.variants.some((v) => v.priceOverride != null)
                          ? " e confira o preço de cada opção."
                          : "."}
                      </p>
                    )}

                  {isPromoActive && (
                    <div className="produto-campo space-y-1 duration-300 animate-in fade-in slide-in-from-top-2">
                      <label
                        htmlFor="product-original-price"
                        className="ml-1 block cursor-pointer text-[11px] font-black uppercase tracking-widest text-zinc-500"
                      >
                        Preço de antes ("De")
                      </label>
                      <div className="group relative">
                        <span className="absolute left-4 top-1/2 -translate-y-1/2 text-sm font-bold text-zinc-600 sm:left-6">
                          R$
                        </span>
                        <LocalBufferedInput
                          id="product-original-price"
                          aria-invalid={!!originalPriceError}
                          aria-describedby={
                            originalPriceError
                              ? "product-original-error"
                              : undefined
                          }
                          name="originalPrice"
                          mask="currency"
                          decimalNaDigitacao
                          inputMode="decimal"
                          value={formData.originalPrice}
                          onFlush={(val) =>
                            setFormData((prev) => ({
                              ...prev,
                              originalPrice: val,
                            }))
                          }
                          placeholder="Ex.: 99,90"
                          className="w-full rounded-xl border border-admin-border bg-zinc-950/50 py-3 pl-11 pr-4 text-base font-black tabular-nums text-white transition-all focus:outline-none focus:ring-2 focus:ring-emerald-500/20 sm:rounded-2xl sm:py-5 sm:pl-14 sm:pr-6 sm:text-lg"
                        />
                      </div>
                      {originalPriceError && (
                        <span
                          id="product-original-error"
                          className="ml-1 mt-1 block text-[11px] font-bold text-red-500"
                        >
                          {originalPriceError}
                        </span>
                      )}
                    </div>
                  )}

                  {/* A prévia sai da MESMA função da loja (`precoDeVitrine`):
                  com variação de preço próprio o menor preço decide se há
                  "De" riscado e selo; sem promoção visível, avisa. */}
                  {isPromoActive &&
                    priceVal > 0 &&
                    vitrine.precoOriginal !== null && (
                      <div
                        data-testid="previa-promocao"
                        className="rounded-xl border border-admin-border bg-admin-raised px-3 py-2.5"
                      >
                        <p className="text-[11px] font-medium text-zinc-500">
                          Na loja o cliente vai ver
                        </p>
                        <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-1">
                          {vitrine.aPartirDe && (
                            <span className="text-[11px] font-medium text-zinc-400">
                              A partir de
                            </span>
                          )}
                          <span
                            className={cn(
                              "text-xl font-bold tabular-nums",
                              CLASSE_PRECO_PROMOCIONAL_FUNDO_ESCURO,
                            )}
                          >
                            {formatCurrency(vitrine.preco)}
                          </span>
                          <span className="text-sm tabular-nums text-zinc-500 line-through">
                            {formatCurrency(vitrine.precoOriginal)}
                          </span>
                          {vitrine.desconto > 0 && (
                            <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-bold text-emerald-300">
                              {vitrine.aPartirDe ? "até " : ""}-
                              {vitrine.desconto}%
                            </span>
                          )}
                        </div>
                        {dicaDescontoPorOpcao && (
                          <p
                            role="note"
                            data-testid="dica-desconto-por-opcao"
                            className={cn(
                              "mt-2 block break-words text-[11px] font-bold leading-tight",
                              dicaDescontoPorOpcao.esgotada
                                ? "text-amber-400"
                                : "text-zinc-400",
                            )}
                          >
                            {dicaDescontoPorOpcao.texto}
                          </p>
                        )}
                      </div>
                    )}
                  {isPromoActive &&
                    priceVal > 0 &&
                    originalPriceVal > priceVal &&
                    vitrine.precoOriginal === null &&
                    !dicaDescontoPorOpcao?.esgotada && (
                      <p
                        data-testid="previa-promocao-sem-efeito"
                        className="ml-1 block text-[11px] font-bold leading-tight text-amber-400"
                      >
                        Com os preços das variações, a loja não mostra promoção.
                      </p>
                    )}
                  {dicaDescontoPorOpcao && vitrine.precoOriginal === null && (
                    <p
                      role="note"
                      data-testid="dica-desconto-por-opcao"
                      className="ml-1 block break-words text-[11px] font-bold leading-tight text-amber-400"
                    >
                      {dicaDescontoPorOpcao.texto}
                    </p>
                  )}
                </div>

                {formData.name && (
                  <div
                    data-testid="resumo-do-produto"
                    className="col-span-2 mt-4 flex items-center gap-4 rounded-[20px] border border-admin-border bg-admin-raised p-3"
                  >
                    {formData.images[0] ? (
                      <ImagemComFallback
                        src={formData.images[0]}
                        alt="Foto principal do produto"
                        className="h-20 w-16 shrink-0 rounded-xl object-cover"
                        fallback={
                          <span className="flex h-20 w-16 shrink-0 flex-col items-center justify-center gap-1 rounded-xl bg-zinc-800 text-[11px] text-zinc-300">
                            <ImageIcon className="size-6" />
                            Sem foto
                          </span>
                        }
                      />
                    ) : (
                      <span className="flex h-20 w-16 shrink-0 flex-col items-center justify-center gap-1 rounded-xl bg-zinc-800 text-[11px] text-zinc-300">
                        <ImageIcon className="size-6" />
                        Sem foto
                      </span>
                    )}
                    <div className="min-w-0 space-y-1">
                      <p className="break-words text-base font-bold">
                        {formData.name}
                      </p>
                      <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-2xl font-bold tabular-nums">
                        {vitrine.aPartirDe && (
                          <span className="text-xs font-medium text-zinc-400">
                            A partir de
                          </span>
                        )}
                        <span
                          className={
                            isPromoActive &&
                            priceVal > 0 &&
                            vitrine.precoOriginal !== null
                              ? CLASSE_PRECO_PROMOCIONAL_FUNDO_ESCURO
                              : undefined
                          }
                        >
                          {formatCurrency(vitrine.preco)}
                        </span>
                        {isPromoActive &&
                          priceVal > 0 &&
                          vitrine.precoOriginal !== null && (
                            <>
                              <span className="text-sm font-normal text-zinc-500 line-through">
                                {formatCurrency(vitrine.precoOriginal)}
                              </span>
                              {vitrine.desconto > 0 && (
                                <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-bold text-emerald-300">
                                  {vitrine.aPartirDe ? "até " : ""}
                                  {vitrine.desconto}% OFF
                                </span>
                              )}
                            </>
                          )}
                      </p>
                      <p className="text-xs text-zinc-400">
                        {formData.variants.length}{" "}
                        {formData.variants.length === 1
                          ? "variação"
                          : "variações"}{" "}
                        · {formData.stock || "0"} un. no total
                      </p>
                    </div>
                  </div>
                )}

                {/* Variações (H1): MONTADA e FECHADA — o conteúdo nunca desmonta
                (SecaoRecolhivel só aplica `hidden`), então estado e botões
                seguem vivos com a seção fechada. `abertaInicial` só vale na
                montagem, e aqui basta: com `productId` o formulário mostra o
                esqueleto (`isLoading`, mais abaixo) e só monta este corpo
                DEPOIS que o produto chegou — `formData.variants` já está
                cheio na primeira montagem. Produto com variações abre
                expandido; sem variações, fechado. */}
                <h2 className="produto-rotulo-secao col-span-2 -mb-1 mt-3">
                  Mais detalhes
                </h2>
                <div data-produto-opcional="" className="col-span-2">
                  <SecaoDoProduto
                    key={chaveDasVariacoes}
                    titulo="Variações"
                    resumo={
                      formData.variants.length === 0
                        ? "tamanho, cor, voltagem"
                        : `${variacoesAtivas} ${variacoesAtivas === 1 ? "ativa" : "ativas"} · ${formData.stock} un. · ${formData.variants.length - variacoesAtivas} ${formData.variants.length - variacoesAtivas === 1 ? "desligada" : "desligadas"}`
                    }
                    abertaInicial={formData.variants.length > 0}
                  >
                    <div className="relative space-y-4">
                      <div
                        data-produto-variacoes-acoes=""
                        className="flex items-center justify-between"
                      >
                        <button
                          type="button"
                          onClick={() => toggleHelp("productVariants")}
                          className="flex min-h-11 min-w-11 shrink-0 touch-manipulation select-none items-center justify-center rounded-full active:scale-95"
                          title="Ajuda / Guia de Variações"
                        >
                          {/* O botão é a área de toque de 44px; o círculo de 32px é só o desenho. */}
                          <span
                            aria-hidden="true"
                            className={cn(
                              "flex size-8 items-center justify-center rounded-full border text-xs font-black transition-all",
                              expandedHelp.productVariants
                                ? "bg-emerald-500 border-emerald-400 text-emerald-950 shadow-md shadow-emerald-500/10 scale-110"
                                : "bg-zinc-950/50 border-admin-border text-zinc-400",
                            )}
                          >
                            ?
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            // O mesmo teto de 60 da grade vale para o "+ Novo": sem isto
                            // o 61º chegava por clique avulso. Ver `grade-de-combinacoes.ts`.
                            const recadoDoTeto = recadoDoTetoDeVariacoes(
                              formData.variants.length,
                            );
                            if (recadoDoTeto) {
                              toast.error(recadoDoTeto);
                              return;
                            }
                            setEditingVariant(null);
                            // Achado ANTES DE CRESCER da revisão: o gate do SALVAR pode
                            // ter escrito erro/aviso de duplicidade no estado do modal
                            // com ele FECHADO (a checagem das variações no submit). O
                            // reset do form abaixo não dispara o efeito limpador quando
                            // o código já estava vazio — limpar aqui garante que uma
                            // variação nova e inocente nunca abra bloqueada.
                            setVariantCodigoBarrasError("");
                            setVariantCodigoBarrasAvisoRede("");
                            const estoqueHerdado =
                              estoqueQueAPrimeiraVariacaoHerda(formData);
                            setVariantFormData({
                              pares: [parNovo()],
                              sku: "",
                              codigoBarras: "",
                              // A primeira variação ligada herda o estoque que o
                              // produto já tem: com variação o estoque do produto é
                              // a soma delas, e nascer com 0 zerava o produto no
                              // salvar. Ver `estoqueQueAPrimeiraVariacaoHerda`.
                              stockIncrement: String(estoqueHerdado),
                              // Não trata um ajuste local do produto como saldo do banco.
                              [ESTOQUE_HERDADO]:
                                !!productId &&
                                (formData.variants.length === 0 ||
                                  estoqueHerdado > 0) &&
                                !estoqueDoProdutoFoiMexido(
                                  formData,
                                  initialData,
                                ),
                              priceOverride: "",
                              active: true,
                              imageUrl: "",
                            });
                            salvandoVariacaoRef.current = false;
                            setShowVariantForm(true);
                          }}
                          className="ml-auto mr-2 min-h-11 flex-1 rounded-2xl border border-solid border-admin-border bg-admin-raised p-3 text-sm font-bold text-white"
                        >
                          + Novo
                        </button>
                        {/* Grade de combinações: gera Cor × Tamanho (até 3 camadas) de uma
                        vez, reaproveitando os valores já usados. O "+ Novo" de uma
                        combinação só continua ao lado, intacto. */}
                        <button
                          type="button"
                          data-testid="abrir-grade"
                          onClick={() => setShowGradeForm(true)}
                          className="min-h-11 flex-1 rounded-2xl border border-solid border-admin-border bg-admin-raised p-3 text-sm font-bold text-white"
                        >
                          + Grade
                        </button>
                      </div>

                      {/* O produto ja esta no estado que mente: dois grupos de variacao.
                      A trava impede chegar aqui, mas produto antigo pode ja estar --
                      e nesse caso o numero de estoque na tela acima esta errado. Dizer
                      isso e' melhor que somar em silencio. */}
                      {produtoTemGrupoDemais && (
                        <div className="space-y-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4">
                          <p className="text-[11px] font-black uppercase tracking-widest text-amber-400">
                            Este produto tem tipos de variação demais
                          </p>
                          <p className="text-[11px] font-medium leading-relaxed text-amber-200/80">
                            Cada produto aceita <b>um tipo só</b> de variação.
                            Com mais de um, o estoque mostrado acima soma as
                            opções em dobro, e o estoque do segundo tipo não
                            diminui com as vendas.
                          </p>
                          <p className="text-[11px] font-medium leading-relaxed text-amber-200/80">
                            Para consertar, cadastre as combinações: edite as
                            variações abaixo e junte tudo num tipo só, com as
                            opções combinadas (ex: <i>Rosa P</i>, <i>Rosa M</i>
                            ).
                          </p>
                        </div>
                      )}

                      {/* Variants Guide Section */}
                      <AnimatePresence>
                        {expandedHelp.productVariants && (
                          <AdminHelpModal
                            isOpen={true}
                            onClose={() => toggleHelp("productVariants")}
                            title="Como usar as Variações"
                            icon={Layers}
                          >
                            <div className="space-y-3 rounded-2xl border border-admin-border bg-zinc-950/40 p-4">
                              <p className="text-[11px] font-medium leading-relaxed text-zinc-400">
                                Variações são as opções do mesmo produto:
                                tamanho, cor, voltagem. Toque em{" "}
                                <b className="text-zinc-350">"+ Grade"</b>,
                                escolha o tipo (ex.: Tamanho) e marque as
                                opções. Para tamanho e cor juntos, toque em{" "}
                                <b className="text-zinc-350">
                                  "+ Adicionar outro atributo"
                                </b>{" "}
                                dentro da grade: cada combinação vira uma opção
                                com estoque próprio. Escolha os dois logo na
                                primeira vez: cada produto usa um tipo só.
                              </p>
                              <ul className="list-none space-y-2 pl-0 text-[11px] font-medium text-zinc-500">
                                <li className="flex items-start gap-2.5">
                                  <div className="mt-1.5 size-1.5 shrink-0 rounded-full bg-emerald-500" />
                                  <span>
                                    <b className="text-zinc-350">
                                      "Preço desta variação":
                                    </b>{" "}
                                    deixe em "Auto" para usar o preço do
                                    produto. Preencha só se esta opção custar
                                    diferente (ex.: um tamanho maior).
                                  </span>
                                </li>
                                <li className="flex items-start gap-2.5">
                                  <div className="mt-1.5 size-1.5 shrink-0 rounded-full bg-emerald-500" />
                                  <span>
                                    <b className="text-zinc-350">
                                      Disponível para venda:
                                    </b>{" "}
                                    {AJUDA_DO_ESTOQUE_DISPONIVEL} Assim que
                                    qualquer variação estiver ativa, o estoque
                                    do produto acima passa a ser a <b>soma</b>{" "}
                                    de todas as variações ativas, e o campo dele
                                    fica travado enquanto isso.
                                  </span>
                                </li>
                                <li className="flex items-start gap-2.5">
                                  <div className="mt-1.5 size-1.5 shrink-0 rounded-full bg-emerald-500" />
                                  <span>
                                    <b className="text-zinc-350">
                                      Foto da variação:
                                    </b>{" "}
                                    escolha a foto desta opção. Quando a cliente
                                    tocar nela na loja, é essa foto que aparece.
                                  </span>
                                </li>
                              </ul>
                            </div>
                          </AdminHelpModal>
                        )}
                      </AnimatePresence>

                      {(variacaoComCodigoBarrasDuplicado ||
                        variacaoComSkuDuplicado) && (
                        <div className="space-y-1 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4">
                          {variacaoComCodigoBarrasDuplicado && (
                            <p className="text-xs font-medium leading-relaxed text-amber-300">
                              {MSG_VARIACOES_CODIGO_BARRAS_DUPLICADO}
                            </p>
                          )}
                          {variacaoComSkuDuplicado && (
                            <p className="text-xs font-medium leading-relaxed text-amber-300">
                              {MSG_VARIACOES_SKU_DUPLICADO}
                            </p>
                          )}
                        </div>
                      )}

                      <div className="space-y-3">
                        {formData.variants.length === 0 ? (
                          <div className="rounded-[20px] border border-admin-border bg-admin-surface p-5 text-center">
                            <p className="text-sm font-bold text-zinc-300">
                              Nenhuma Variação Adicionada
                            </p>
                          </div>
                        ) : (
                          formData.variants.map((v) => (
                            <VariantItem
                              key={v.id}
                              variant={v}
                              onEdit={handleEditVariant}
                              onDelete={handleDeleteVariant}
                              onToggleActive={handleToggleVariantActive}
                            />
                          ))
                        )}
                      </div>
                    </div>
                  </SecaoDoProduto>
                </div>

                <div data-produto-opcional="" className="col-span-2">
                  {/* Custo e lucro (H1): o Preço de venda subiu para o básico; aqui
            ficam só o custo e a análise de lucro (a promoção De/Por, que o
            CLIENTE vê, mora junto do Preço de venda). MONTADA e
            FECHADA; um erro de validação dentro dela a abre sozinha. O AVISO
            de custo maior que o preço não é erro (não bloqueia o salvar), por
            isso não força a abertura. */}
                  <SecaoDoProduto
                    titulo="Custo e lucro"
                    aviso={avisoDeCusto}
                    resumo={
                      priceVal > 0 && temCustoInformado
                        ? `${rotuloDoLucro} ${formatCurrency(lucroUnit)} · margem ${percentualComUmaCasa(marginPct)}`
                        : "opcional"
                    }
                    temErro={!!costError && !costError.startsWith("Aviso")}
                  >
                    <div className="relative space-y-4">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => toggleHelp("productPricing")}
                            className="flex min-h-11 min-w-11 shrink-0 touch-manipulation select-none items-center justify-center rounded-full active:scale-95"
                            title="Ajuda / Guia de Precificação"
                          >
                            {/* O botão é a área de toque de 44px; o círculo de 32px é só o desenho. */}
                            <span
                              aria-hidden="true"
                              className={cn(
                                "flex size-8 items-center justify-center rounded-full border text-xs font-black transition-all",
                                expandedHelp.productPricing
                                  ? "bg-emerald-500 border-emerald-400 text-emerald-950 shadow-md shadow-emerald-500/10 scale-110"
                                  : "bg-zinc-950/50 border-admin-border text-zinc-400",
                              )}
                            >
                              ?
                            </span>
                          </button>
                        </div>
                      </div>

                      {/* Pricing Guide Section */}
                      <AnimatePresence>
                        {expandedHelp.productPricing && (
                          <AdminHelpModal
                            isOpen={true}
                            onClose={() => toggleHelp("productPricing")}
                            title="Guia de Custos e Margens"
                            icon={DollarSign}
                          >
                            <div className="space-y-4 rounded-2xl border border-admin-border bg-zinc-950/40 p-5">
                              <p className="text-[11px] font-medium leading-relaxed text-zinc-400">
                                Configure os preços de forma estratégica. O
                                sistema calcula a lucratividade automaticamente
                                em tempo real.
                              </p>
                              <ul className="list-none space-y-3 pl-0 text-[11px] font-medium text-zinc-500">
                                <li className="flex items-start gap-2.5">
                                  <div className="mt-1.5 size-1.5 shrink-0 rounded-full bg-emerald-500" />
                                  <span>
                                    <b className="text-zinc-350">
                                      Preço de Custo (Opcional):
                                    </b>{" "}
                                    O valor total que você pagou para adquirir
                                    ou fabricar o produto. Esse dado é
                                    estritamente confidencial e é usado apenas
                                    pelo sistema para calcular a margem e o
                                    lucro exibidos abaixo.
                                  </span>
                                </li>
                                <li className="flex items-start gap-2.5">
                                  <div className="mt-1.5 size-1.5 shrink-0 rounded-full bg-emerald-500" />
                                  <span>
                                    <b className="text-zinc-350">
                                      Preço de Venda:
                                    </b>{" "}
                                    O preço final cobrado do cliente. Pense em
                                    embutir custos fixos, impostos e taxas para
                                    manter sua operação saudável.
                                  </span>
                                </li>
                                <li className="flex items-start gap-2.5">
                                  <div className="mt-1.5 size-1.5 shrink-0 rounded-full bg-emerald-500" />
                                  <span>
                                    <b className="text-zinc-350">
                                      Painel de Lucratividade:
                                    </b>{" "}
                                    O sistema analisa a diferença entre o preço
                                    de venda e o preço de custo. É recomendada
                                    uma margem de lucro de pelo menos 30%.
                                    Abaixo disso aparece “Lucro baixo”; com
                                    custo igual ao preço, “Sem lucro”; com custo
                                    maior que o preço, “Prejuízo”.
                                  </span>
                                </li>
                              </ul>
                            </div>
                          </AdminHelpModal>
                        )}
                      </AnimatePresence>

                      <div className="grid grid-cols-1 gap-3">
                        <div className="produto-campo space-y-1.5">
                          <label
                            htmlFor="product-cost-price"
                            className="ml-1 block cursor-pointer text-[11px] font-black uppercase tracking-widest text-zinc-500"
                          >
                            Preço de Custo
                          </label>
                          <div className="group relative">
                            <span className="absolute left-4 top-1/2 -translate-y-1/2 text-sm font-bold text-zinc-600 sm:left-6">
                              R$
                            </span>
                            <LocalBufferedInput
                              id="product-cost-price"
                              aria-invalid={
                                !!costError && !costError.startsWith("Aviso")
                              }
                              aria-describedby={
                                costError ? "product-cost-error" : undefined
                              }
                              name="costPrice"
                              mask="currency"
                              decimalNaDigitacao
                              inputMode="decimal"
                              zeroVazio
                              zeroDigitadoVale
                              value={formData.costPrice}
                              onFlush={(val) =>
                                setFormData((prev) => ({
                                  ...prev,
                                  costPrice: val,
                                }))
                              }
                              className="w-full rounded-xl border border-admin-border bg-zinc-950/50 py-3 pl-11 pr-4 text-base font-black tabular-nums text-white transition-all focus:outline-none focus:ring-2 focus:ring-emerald-500/20 sm:rounded-2xl sm:py-5 sm:pl-14 sm:pr-6 sm:text-lg"
                            />
                          </div>
                          {costError && (
                            <span
                              id="product-cost-error"
                              className={cn(
                                "text-[11px] font-bold mt-1 ml-1 block",
                                costError.includes("Aviso")
                                  ? "text-amber-500"
                                  : "text-red-500",
                              )}
                            >
                              {costError}
                            </span>
                          )}
                        </div>
                      </div>

                      {priceVal > 0 && temCustoInformado && (
                        <div className="space-y-4 rounded-[20px] border border-admin-border bg-admin-raised p-4">
                          <div
                            className={cn(
                              "flex flex-wrap items-end justify-between gap-3",
                              corDoLucro,
                            )}
                          >
                            <div>
                              <p className="text-xs text-zinc-400">
                                {rotuloDoLucro} por unidade
                              </p>
                              <p className="mt-1 text-xl font-bold tabular-nums">
                                {formatCurrency(lucroUnit)}
                              </p>
                            </div>
                            <div className="text-right">
                              <p className="text-xs text-zinc-400">Margem</p>
                              <p className="mt-1 text-xl font-bold tabular-nums">
                                {percentualComUmaCasa(marginPct)}
                              </p>
                            </div>
                          </div>
                          <div
                            className="h-2 overflow-hidden rounded-full bg-zinc-800"
                            aria-hidden="true"
                          >
                            <div
                              className={`h-full rounded-full ${marginPct >= 30 ? "bg-emerald-400" : "bg-orange-400"}`}
                              style={{
                                width: `${Math.min(100, Math.max(0, marginPct))}%`,
                              }}
                            />
                          </div>
                          <p className={`text-xs ${corDoLucro}`}>
                            Análise do Sistema · {analiseDoLucro}
                          </p>
                        </div>
                      )}
                    </div>
                  </SecaoDoProduto>
                </div>

                {/* Peso e medidas (H1): MONTADA e FECHADA. Com entrega local a
                seção nem existe — como o campo já não existia. */}
                {!isLocalShipping && (
                  <div data-produto-opcional="" className="col-span-2">
                    <SecaoDoProduto
                      titulo="Peso e medidas"
                      aviso={avisoDasMedidas}
                      resumo={
                        formData.weightKg &&
                        formData.widthCm &&
                        formData.heightCm &&
                        formData.lengthCm
                          ? `${formData.weightKg} kg · ${formData.widthCm} × ${formData.heightCm} × ${formData.lengthCm} cm`
                          : "para o frete"
                      }
                    >
                      <div className="space-y-3">
                        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                          <div className="space-y-1">
                            <label
                              htmlFor="product-weight"
                              className="ml-1 block cursor-pointer text-[11px] font-black uppercase tracking-wider text-zinc-500"
                            >
                              Peso (kg)
                            </label>
                            <LocalBufferedInput
                              id="product-weight"
                              name="weightKg"
                              type="number"
                              inputMode="decimal"
                              step="0.001"
                              min="0"
                              placeholder="Ex.: 0,350"
                              value={formData.weightKg}
                              onFlush={(val) =>
                                setFormData((prev) => ({
                                  ...prev,
                                  weightKg: val,
                                }))
                              }
                              aria-invalid={pesoError ? true : undefined}
                              aria-describedby={
                                pesoError ? "product-weight-erro" : undefined
                              }
                              className="w-full rounded-lg border border-admin-border bg-zinc-950/50 px-3 py-2.5 text-xs font-bold text-white transition-all focus:outline-none focus:ring-2 focus:ring-emerald-500/20 sm:rounded-xl sm:px-4 sm:py-3.5"
                            />
                            {pesoError && (
                              <span
                                id="product-weight-erro"
                                className="ml-1 block text-[11px] font-bold text-red-500"
                              >
                                {pesoError}
                              </span>
                            )}
                            {pesoEmGramasTalvez && (
                              <span
                                id="product-weight-aviso"
                                role="status"
                                className="ml-1 block text-[11px] font-medium text-amber-300"
                              >
                                Isso é mais de 30 kg. Se você quis dizer gramas,
                                digite {pesoEmGramasTalvez.kg} para{" "}
                                {pesoEmGramasTalvez.g} g.
                              </span>
                            )}
                          </div>
                          <div className="space-y-1">
                            <label
                              htmlFor="product-width"
                              className="ml-1 block cursor-pointer text-[11px] font-black uppercase tracking-wider text-zinc-500"
                            >
                              Largura (cm)
                            </label>
                            <LocalBufferedInput
                              id="product-width"
                              name="widthCm"
                              type="number"
                              inputMode="decimal"
                              min="0"
                              placeholder="Ex.: 15"
                              value={formData.widthCm}
                              onFlush={(val) =>
                                setFormData((prev) => ({
                                  ...prev,
                                  widthCm: val,
                                }))
                              }
                              aria-invalid={larguraError ? true : undefined}
                              aria-describedby={
                                larguraError ? "product-width-erro" : undefined
                              }
                              className="w-full rounded-lg border border-admin-border bg-zinc-950/50 px-3 py-2.5 text-xs font-bold text-white transition-all focus:outline-none focus:ring-2 focus:ring-emerald-500/20 sm:rounded-xl sm:px-4 sm:py-3.5"
                            />
                            {larguraError && (
                              <span
                                id="product-width-erro"
                                className="ml-1 block text-[11px] font-bold text-red-500"
                              >
                                {larguraError}
                              </span>
                            )}
                          </div>
                          <div className="space-y-1">
                            <label
                              htmlFor="product-height"
                              className="ml-1 block cursor-pointer text-[11px] font-black uppercase tracking-wider text-zinc-500"
                            >
                              Altura (cm)
                            </label>
                            <LocalBufferedInput
                              id="product-height"
                              name="heightCm"
                              type="number"
                              inputMode="decimal"
                              min="0"
                              placeholder="Ex.: 15"
                              value={formData.heightCm}
                              onFlush={(val) =>
                                setFormData((prev) => ({
                                  ...prev,
                                  heightCm: val,
                                }))
                              }
                              aria-invalid={alturaError ? true : undefined}
                              aria-describedby={
                                alturaError ? "product-height-erro" : undefined
                              }
                              className="w-full rounded-lg border border-admin-border bg-zinc-950/50 px-3 py-2.5 text-xs font-bold text-white transition-all focus:outline-none focus:ring-2 focus:ring-emerald-500/20 sm:rounded-xl sm:px-4 sm:py-3.5"
                            />
                            {alturaError && (
                              <span
                                id="product-height-erro"
                                className="ml-1 block text-[11px] font-bold text-red-500"
                              >
                                {alturaError}
                              </span>
                            )}
                          </div>
                          <div className="space-y-1">
                            <label
                              htmlFor="product-length"
                              className="ml-1 block cursor-pointer text-[11px] font-black uppercase tracking-wider text-zinc-500 xl:whitespace-normal xl:break-words"
                            >
                              Comprimento (cm)
                            </label>
                            <LocalBufferedInput
                              id="product-length"
                              name="lengthCm"
                              type="number"
                              inputMode="decimal"
                              min="0"
                              placeholder="Ex.: 15"
                              value={formData.lengthCm}
                              onFlush={(val) =>
                                setFormData((prev) => ({
                                  ...prev,
                                  lengthCm: val,
                                }))
                              }
                              aria-invalid={comprimentoError ? true : undefined}
                              aria-describedby={
                                comprimentoError
                                  ? "product-length-erro"
                                  : undefined
                              }
                              className="w-full rounded-lg border border-admin-border bg-zinc-950/50 px-3 py-2.5 text-xs font-bold text-white transition-all focus:outline-none focus:ring-2 focus:ring-emerald-500/20 sm:rounded-xl sm:px-4 sm:py-3.5"
                            />
                            {comprimentoError && (
                              <span
                                id="product-length-erro"
                                className="ml-1 block text-[11px] font-bold text-red-500"
                              >
                                {comprimentoError}
                              </span>
                            )}
                          </div>
                        </div>
                        <span className="block text-[11px] font-medium leading-normal text-zinc-400">
                          * O peso e as dimensões da embalagem individual são
                          utilizados para a cotação de frete automática
                          (Correios/Melhor Envio/Frenet). Se não informados, o
                          sistema utilizará valores padrão (0,3 kg e 15x15x15
                          cm).
                        </span>
                      </div>
                    </SecaoDoProduto>
                  </div>
                )}
                <div data-produto-opcional="" className="col-span-2">
                  {/* Códigos e câmera: código interno, código de barras e aviso de estoque
            — raros no dia a dia, mas nada se apaga. MONTADA e FECHADA; erro
            em qualquer um dos três (formato, duplicidade ou número inválido)
            a abre sozinha. */}
                  <SecaoDoProduto
                    titulo="Códigos e câmera"
                    aviso={avisoDosCodigos}
                    resumo={
                      formData.sku
                        ? `${formData.sku} · aviso em ${formData.estoqueMinimo || "5"} un.`
                        : "Código interno, código de barras e aviso de estoque"
                    }
                    temErro={
                      !!skuError || !!codigoBarrasError || !!estoqueMinimoError
                    }
                  >
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-6">
                      <CodigoDoProduto
                        automatico={skuAutomatico}
                        onAlternar={alternarSkuAutomatico}
                        codigoGerado={codigoAuto}
                        onOutro={gerarOutroSku}
                        valorManual={formData.sku}
                        onManual={(val) =>
                          setFormData((prev) => ({ ...prev, sku: val }))
                        }
                        erro={skuError}
                        rotuloDoCampo="Código interno (SKU)"
                      />

                      <div className="space-y-1.5 md:space-y-3">
                        <label
                          htmlFor="product-codigo-barras"
                          className="ml-1 text-[11px] font-black uppercase tracking-widest text-zinc-500"
                        >
                          Código de barras
                        </label>
                        {/* No celular o botão desce para baixo do campo: lado a lado,
                  os 13 dígitos não cabiam (onda J). */}
                        <div className="flex flex-col gap-2 xs:flex-row">
                          <LocalBufferedInput
                            id="product-codigo-barras"
                            aria-invalid={!!codigoBarrasError}
                            aria-describedby={
                              codigoBarrasError
                                ? "product-barcode-error"
                                : undefined
                            }
                            name="product-codigo-barras"
                            type="text"
                            inputMode="text"
                            data-testid="codigo-barras-produto"
                            value={formData.codigoBarras}
                            onFlush={(val) =>
                              setFormData((prev) => ({
                                ...prev,
                                codigoBarras: normalizarCodigoBarras(val),
                              }))
                            }
                            onBlur={(e) =>
                              aoSairDoCampoDeCodigoDeBarras(
                                e.target.value,
                                "produto",
                              )
                            }
                            placeholder="Ex.: 7891234567890"
                            className="w-full rounded-xl border border-admin-border bg-zinc-950/50 px-4 py-3 font-mono text-sm font-black tabular-nums text-white transition-all placeholder:text-zinc-800 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 sm:rounded-2xl sm:px-6 sm:py-5"
                          />
                          {/* C5.3 — some sem câmera: o leitor físico USB digita direto
                    no campo acima, sem precisar deste botão. */}
                          {temCameraDisponivel() && (
                            <button
                              type="button"
                              onClick={(evento) =>
                                abrirLeitor("produto", evento.currentTarget)
                              }
                              className="flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-solid border-emerald-500/20 bg-emerald-500/10 px-4 text-[11px] font-black uppercase tracking-widest text-emerald-500 transition-all hover:bg-emerald-500 hover:text-emerald-950 active:scale-95 sm:rounded-2xl"
                              title="Ler com a câmera"
                            >
                              <Camera className="size-4" />
                              Ler com a câmera
                            </button>
                          )}
                        </div>
                        <span className="ml-1 mt-1 block text-[11px] leading-tight text-zinc-400">
                          Opcional. É o código impresso na embalagem; a tela
                          Vender lê ele pela câmera.
                        </span>
                        {codigoBarrasError && (
                          <span
                            id="product-barcode-error"
                            className="ml-1 mt-1 block text-[11px] font-bold text-red-500"
                          >
                            {codigoBarrasError}
                          </span>
                        )}
                        {!codigoBarrasError && codigoBarrasAvisoRede && (
                          <span className="ml-1 mt-1 block text-[11px] font-bold text-amber-500">
                            {codigoBarrasAvisoRede}
                          </span>
                        )}
                      </div>

                      <div className="space-y-1.5 md:space-y-3">
                        <label
                          htmlFor="product-estoque-minimo"
                          className="ml-1 text-[11px] font-black uppercase tracking-widest text-zinc-500"
                        >
                          Avisar quando o estoque chegar a
                        </label>
                        <LocalBufferedInput
                          id="product-estoque-minimo"
                          name="product-estoque-minimo"
                          type="number"
                          min="0"
                          step="1"
                          inputMode="numeric"
                          value={formData.estoqueMinimo}
                          onFlush={(val) =>
                            setFormData((prev) => ({
                              ...prev,
                              estoqueMinimo: val,
                            }))
                          }
                          placeholder="Ex.: 5"
                          aria-invalid={estoqueMinimoError ? true : undefined}
                          aria-describedby={
                            estoqueMinimoError
                              ? "product-estoque-minimo-dica product-estoque-minimo-erro"
                              : "product-estoque-minimo-dica"
                          }
                          className="w-full rounded-xl border border-admin-border bg-zinc-950/50 px-4 py-3 text-sm font-black text-white transition-all placeholder:text-zinc-800 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 sm:rounded-2xl sm:px-6 sm:py-5"
                        />
                        <span
                          id="product-estoque-minimo-dica"
                          className="ml-1 mt-1 block text-[11px] leading-tight text-zinc-400"
                        >
                          Vazio usa o padrão (5). Com variações ativas, vale a
                          soma do estoque delas.
                        </span>
                        {estoqueMinimoError && (
                          <span
                            id="product-estoque-minimo-erro"
                            className="ml-1 mt-1 block text-[11px] font-bold text-red-500"
                          >
                            {estoqueMinimoError}
                          </span>
                        )}
                      </div>
                    </div>
                  </SecaoDoProduto>
                </div>

                <div data-produto-opcional="" className="col-span-2">
                  {/* Na loja: três chaves que o modelo já tinha e o salvar já gravava
            (`ativo`, `is_bestseller`, `frete_gratis`) — só não tinham tela.
            MONTADA e FECHADA, como as outras. */}
                  <SecaoDoProduto
                    titulo="Na loja"
                    resumo={[
                      formData.isActive
                        ? "Aparece na loja"
                        : "Escondido da loja",
                      formData.isBestseller ? "Em destaque" : null,
                      formData.freeShipping ? "Frete grátis" : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  >
                    <div className="space-y-1">
                      <InterruptorDoProduto
                        rotulo="Aparece na loja"
                        descricao="Desligue para guardar o produto sem mostrar aos clientes."
                        ligado={formData.isActive}
                        onAlternar={() =>
                          setFormData((prev) => ({
                            ...prev,
                            isActive: !prev.isActive,
                          }))
                        }
                      />
                      <InterruptorDoProduto
                        rotulo="Em destaque"
                        descricao="Mostra o selo “Em alta” e inclui na vitrine de destaques automática. A seleção manual não muda."
                        ligado={formData.isBestseller}
                        onAlternar={() =>
                          setFormData((prev) => ({
                            ...prev,
                            isBestseller: !prev.isBestseller,
                          }))
                        }
                      />
                      <InterruptorDoProduto
                        rotulo="Frete grátis neste produto"
                        descricao="Marca o produto para a regra “Só produtos marcados” do frete."
                        ligado={formData.freeShipping}
                        onAlternar={() =>
                          setFormData((prev) => ({
                            ...prev,
                            freeShipping: !prev.freeShipping,
                          }))
                        }
                      >
                        {formData.freeShipping && freteDeProdutoSemEfeito ? (
                          <p
                            data-testid="aviso-frete-por-produto"
                            role="status"
                            className="mt-2 flex items-start gap-2 px-1 text-xs text-amber-300"
                          >
                            <AlertTriangle
                              aria-hidden="true"
                              className="mt-0.5 size-4 shrink-0"
                            />
                            Hoje a loja não usa “Só produtos marcados”. A marca
                            fica guardada, mas só vale quando você escolher essa
                            regra em {NOMES_DO_PAINEL["admin-shipping"]}.
                          </p>
                        ) : null}
                      </InterruptorDoProduto>
                    </div>
                  </SecaoDoProduto>
                </div>
              </div>
            </section>
            {/* O guia "Como cadastrar um produto" já tem o botão "?" do
            cabeçalho (o mesmo `setShowHelpModal`): aqui só resta o ID. */}
            {productId && (
              <p className="break-all text-[11px] text-zinc-400">
                Número no sistema · {productId}
              </p>
            )}
          </fieldset>
        </RascunhosBufferizados.Provider>
      </motion.form>

      {/* Image Cropper Modal */}
      <AnimatePresence>
        {isAdjusterOpen && (
          <ImageAdjuster
            isOpen={isAdjusterOpen}
            onClose={fecharRecorte}
            imageUrl={adjustingImgUrl}
            onConfirm={handleAdjustConfirm}
            isSubmitting={isUploadingAdjusted}
            perguntarAntesDeDescartar
            solicitarFechamentoRef={solicitarFechamentoDoRecorte}
          />
        )}
      </AnimatePresence>

      <AcaoDaBarra aria-label="Ações do produto">
        <div className="produto-acoes mx-auto w-full max-w-3xl space-y-1.5">
          {conflitoDePrecosComGrade && (
            <div className="space-y-1 px-1 text-xs text-amber-300">
              <div role="alert">
                <p>
                  Este produto mudou depois que você abriu a tela. Nada foi
                  salvo.
                </p>
                {linhaDoPrecoEmConflito(
                  "Preço de venda",
                  conflitoDePrecosComGrade.price,
                  formData.price,
                  mexeuNoValor(formData.price, initialData.price),
                )}
                {linhaDoPrecoEmConflito(
                  "Custo",
                  conflitoDePrecosComGrade.costPrice,
                  formData.costPrice,
                  mexeuNoValor(formData.costPrice, initialData.costPrice),
                )}
                {linhaDoPrecoEmConflito(
                  "Preço de antes",
                  conflitoDePrecosComGrade.originalPrice,
                  isPromoActive ? formData.originalPrice : "",
                  mexeuNoPrecoDeAntes(),
                )}
                {conflitoDePrecosComGrade.grade.map(({ id, atual }) => {
                  const naTela = formData.variants.find((v) => v.id === id);
                  return (
                    naTela && (
                      <p key={id}>
                        {naTela.value} · Atual: {textoDoPrecoDaGrade(atual)} ·
                        Digitado: {textoDoPrecoDaGrade(naTela.priceOverride)}
                      </p>
                    )
                  );
                })}
              </div>
              <button
                type="button"
                onClick={confirmarPrecosDoRascunho}
                className="min-h-11 rounded-full bg-admin-raised px-4 text-xs font-bold text-white"
              >
                Confirmar preço digitado
              </button>
            </div>
          )}
          {precisaRecarregar && (
            <p
              data-testid="precisa-recarregar"
              role="status"
              className="produto-status flex flex-wrap items-center gap-x-2 px-1 text-xs font-medium text-amber-300"
            >
              <AlertTriangle className="size-4 shrink-0 text-amber-400" />
              <span>Recarregue a tela antes de salvar de novo.</span>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="min-h-11 rounded-full bg-admin-raised px-4 text-xs font-bold text-white"
              >
                Recarregar
              </button>
            </p>
          )}
          {motivoDoBloqueio && !precisaRecarregar && (
            <p
              data-testid="motivo-do-bloqueio"
              role="status"
              className="produto-status flex items-center gap-2 px-1 text-xs font-bold text-amber-300"
            >
              <AlertTriangle className="size-4 shrink-0 text-amber-400" />
              {/* UMA frase curta na tela; a frase completa (com a lista do que
                falta) fica no texto só-para-leitor de tela e no título. Com
                erro num CAMPO (e não foto subindo), a frase vira um botão que
                leva até o campo — abre a seção recolhida onde o erro ficou
                escondido e põe o foco nele. O botão de salvar continua
                desligado; isto só mostra o caminho. */}
              {!isImageUploading && idDoCampoDoBloqueio() ? (
                <button
                  type="button"
                  title={motivoDoBloqueio}
                  onClick={() => {
                    const id = idDoCampoDoBloqueio();
                    if (id) mostrarEFocarCampo(id);
                  }}
                  className="-my-3.5 min-h-11 min-w-0 truncate text-left font-bold"
                >
                  <span className="sr-only">{motivoDoBloqueio}</span>
                  <span aria-hidden="true">
                    {fraseCurtaDaBarra} · toque para ver
                  </span>
                </button>
              ) : (
                <span title={motivoDoBloqueio} className="min-w-0 truncate">
                  <span className="sr-only">{motivoDoBloqueio}</span>
                  <span aria-hidden="true">{fraseCurtaDaBarra}</span>
                </span>
              )}
            </p>
          )}
          {!motivoDoBloqueio &&
            !isOffline &&
            !precisaRecarregar &&
            !conflitoDePrecosComGrade && (
              <p
                className="produto-status flex items-center gap-2 px-1 text-xs font-bold text-emerald-300"
                role="status"
              >
                <Check aria-hidden="true" className="size-4 shrink-0" />
                {showSuccess
                  ? "Salvo · voltando à lista"
                  : isSubmitting
                    ? "Salvando alterações…"
                    : productId
                      ? "Alterações prontas para salvar"
                      : "Tudo pronto para publicar"}
              </p>
            )}
          {Object.entries(avisosDaBarra).map(([tipo, aviso]) =>
            // LOTE-783: o aviso de frete (3 linhas na barra fixa) vira UMA
            // linha que abre no toque. Os de preço ("Confira: o preço…") são
            // curtos e de dinheiro: continuam abertos.
            aviso && tipo === "frete" ? (
              <div key={tipo} role="status" className="px-1">
                <AjudaRecolhivel
                  tom="atencao"
                  rotulo="Peso e medidas em branco"
                >
                  {aviso}
                </AjudaRecolhivel>
              </div>
            ) : aviso ? (
              <p
                key={tipo}
                role="status"
                className="flex items-start gap-2 px-1 text-xs font-medium text-amber-300"
              >
                <AlertTriangle aria-hidden="true" className="size-4 shrink-0" />
                <span className="min-w-0 whitespace-normal">{aviso}</span>
              </p>
            ) : null,
          )}
          <div
            data-produto-acoes-botoes=""
            className="grid grid-cols-[minmax(0,1fr)_auto] gap-2"
          >
            {/* O botão cinza não recebe toque (pointer-events: none): o toque
                cai neste invólucro e leva ao primeiro campo que falta. Pelo
                teclado, o caminho é a frase acima (botão de verdade). */}
            <div
              role="presentation"
              className="min-w-0"
              onClick={() => {
                if (!botaoDeSalvarDesligado || isImageUploading) return;
                if (
                  !salvandoProdutoRef.current &&
                  !aguardandoDescargaDoFormRef.current &&
                  !isSubmitting &&
                  !showSuccess &&
                  !precisaRecarregar &&
                  !conflitoDePrecosComGrade &&
                  !isOffline &&
                  descarregarRascunhosDoForm()
                ) {
                  aguardandoDescargaDoFormRef.current = true;
                  setAcaoDoFormAposDescarga("validando");
                  return;
                }
                const id = idDoCampoDoBloqueio();
                if (id) mostrarEFocarCampo(id);
              }}
            >
              <button
                type="button"
                onClick={() => handleSubmit()}
                disabled={botaoDeSalvarDesligado}
                className="produto-salvar flex min-h-11 w-full min-w-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3 text-base font-bold transition-colors disabled:pointer-events-none"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="size-5 animate-spin" />
                    Salvando...
                  </>
                ) : showSuccess ? (
                  <>
                    <Check className="size-5" />
                    Salvo
                  </>
                ) : isOffline ? (
                  <>
                    <AlertTriangle className="size-5" />
                    Offline
                  </>
                ) : (
                  <>
                    {productId ? (
                      <Check className="size-5" />
                    ) : (
                      <Plus className="size-5" />
                    )}
                    {productId ? "Salvar alterações" : "Publicar"}
                  </>
                )}
              </button>
            </div>
            <button
              type="button"
              onClick={() => setIsPreviewOpen(true)}
              className="produto-prever flex min-h-11 min-w-11 items-center justify-center rounded-full border border-solid border-admin-border-strong bg-admin-surface px-4 text-sm font-bold"
            >
              Ver app
            </button>
          </div>
        </div>
      </AcaoDaBarra>

      {/* Live Preview Fullscreen Modal */}
      <AnimatePresence>
        {isPreviewOpen && (
          <PhoneSimulator
            onClose={() => setIsPreviewOpen(false)}
            formData={formData}
            previewMode={previewMode}
            setPreviewMode={setPreviewMode}
            previewImgIndex={previewImgIndex}
            setPreviewImgIndex={setPreviewImgIndex}
            previewSelectedVariants={previewSelectedVariants}
            setPreviewSelectedVariants={setPreviewSelectedVariants}
            activeDetailTab={activeDetailTab}
            setActiveDetailTab={setActiveDetailTab}
          />
        )}
      </AnimatePresence>
      {/* Modal de Ajuda */}
      <AdminHelpModal
        isOpen={showHelpModal}
        onClose={() => setShowHelpModal(false)}
        title="Como cadastrar um produto"
      >
        <div className="space-y-4">
          <p className="text-xs leading-relaxed text-zinc-400">
            Nesta tela você pode cadastrar novos produtos ou editar produtos
            existentes no catálogo da sua loja. Preencha os campos com atenção
            para garantir a melhor experiência para os compradores.
          </p>

          <div className="space-y-3">
            <h4 className="border-l-2 border-blue-400 pl-2 text-xs font-bold text-zinc-400">
              Estrutura do Formulário
            </h4>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1 rounded-2xl border border-admin-border bg-zinc-900/40 p-4">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-white">
                  <Package className="size-4 text-emerald-500" />
                  Informações Básicas & Código interno
                </div>
                <p className="text-xs text-zinc-400">
                  Nome do produto, descrição detalhada e o{" "}
                  <strong className="text-white">Código interno</strong>{" "}
                  (referência livre, em Códigos e câmera; só o código interno de
                  cada variação precisa ser único). O{" "}
                  <strong className="text-white">Código de Barras</strong> é
                  opcional, identifica a embalagem física, precisa ser único no
                  catálogo inteiro e é o que a tela Vender lê no balcão.
                </p>
              </div>

              <div className="space-y-1 rounded-2xl border border-admin-border bg-zinc-900/40 p-4">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-white">
                  <DollarSign className="size-4 text-emerald-300" />
                  Custo e lucro
                </div>
                <p className="text-xs text-zinc-400">
                  Configure o preço de venda e o custo unitário. O sistema
                  calcula automaticamente o lucro (preço de venda menos custo) e
                  a margem.
                </p>
              </div>

              <div className="space-y-1 rounded-2xl border border-admin-border bg-zinc-900/40 p-4">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-white">
                  <Layers className="size-4 text-sky-500" />
                  Variações
                </div>
                <p className="text-xs text-zinc-400">
                  Adicione variantes (como cores, tamanhos ou voltagens) com
                  estoques separados e possíveis acréscimos ou descontos de
                  preço.
                </p>
              </div>

              <div className="space-y-1 rounded-2xl border border-admin-border bg-zinc-900/40 p-4">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-white">
                  <ShieldCheck className="size-4 text-purple-500" />
                  Fotos
                </div>
                <p className="text-xs text-zinc-400">
                  Adicione fotos e organize a galeria de imagens para a vitrine
                  do produto.
                </p>
              </div>
            </div>
          </div>

          <div className="space-y-3">
            <h4 className="border-l-2 border-blue-400 pl-2 text-xs font-bold text-zinc-400">
              Dicas para um Cadastro de Sucesso
            </h4>
            <ul className="list-inside list-disc space-y-2 text-xs text-zinc-400">
              <li>
                Use fotos de alta qualidade com fundo claro ou neutro (formato
                4:5; use o recorte Vitrine).
              </li>
              <li>
                Descreva detalhadamente o produto, incluindo dimensões,
                materiais e políticas de garantia.
              </li>
              <li>
                O código interno do produto é livre — a loja não te impede de
                repetir (é só uma referência sua). Já o código interno de cada
                VARIAÇÃO precisa ser único: o sistema recusa salvar um que já
                exista em qualquer outra variação já cadastrada (inclusive de
                produtos excluídos).
              </li>
              <li>
                O Código de Barras (opcional) identifica a EMBALAGEM física do
                produto — diferente do código interno, que é uso interno seu.
                Ele precisa ser único no catálogo inteiro (o mesmo código não
                pode estar em outro produto ou variação) e é o que a tela Vender
                lê no balcão. Se o produto tem variações, cadastre o código em
                CADA variação: a caixa da PP tem um código diferente da caixa da
                M.
              </li>
            </ul>
          </div>
        </div>
      </AdminHelpModal>

      {/* Diálogo de Confirmação de Exclusão de Variante */}
      <AlertDialog
        open={variantToDelete !== null}
        onOpenChange={(open) => !open && setVariantToDelete(null)}
      >
        <AlertDialogContent className="max-w-md rounded-3xl border border-admin-border bg-zinc-950">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-lg font-bold text-white">
              Excluir variante?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-xs text-zinc-400">
              {variacaoEmExclusao && (
                <>
                  {dividirEmAtributos(
                    variacaoEmExclusao.name,
                    variacaoEmExclusao.value,
                  )
                    .map((par) => `${par.name}: ${par.value}`)
                    .join(" · ")}
                  {". Estoque: "}
                  {Number.isFinite(variacaoEmExclusao.stockIncrement)
                    ? `${variacaoEmExclusao.stockIncrement} un.`
                    : "a preencher"}{" "}
                </>
              )}
              Ela será removida da lista. Para guardar essa alteração no
              sistema, você precisa salvar o formulário do produto.
              {estoqueSemVariacoes > 0 ? (
                <>
                  {" "}
                  Se a exclusão for concluída ao salvar, este produto continuará
                  à venda com {estoqueSemVariacoes}{" "}
                  {estoqueSemVariacoes === 1 ? "unidade" : "unidades"}, sem
                  escolha de tamanho.
                </>
              ) : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="mt-4 gap-2">
            <AlertDialogCancel className="min-h-11 rounded-xl border border-0 border-admin-border bg-white/5 px-4 py-2 text-xs font-bold text-zinc-400 hover:bg-white/10 hover:text-white">
              Cancelar
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmDeleteVariant}
              className="min-h-11 rounded-xl border-0 bg-red-600 px-4 py-2 text-xs font-bold text-white hover:bg-red-700"
            >
              Excluir Variante
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Confirmação ao trocar o nome de uma variação já gravada, e ao
          renomear o tipo de todas as opções. Fica ACIMA do modal de variação
          (z-[100]) de onde a lojista veio. */}
      <AlertDialog
        open={renomearPendente !== null}
        onOpenChange={(open) => !open && setRenomearPendente(null)}
      >
        <AlertDialogContent
          overlayClassName="z-[130]"
          className="z-[130] max-w-md rounded-3xl border border-admin-border bg-zinc-950"
        >
          <AlertDialogHeader>
            <AlertDialogTitle className="text-lg font-bold text-white">
              Trocar o nome?
            </AlertDialogTitle>
            <AlertDialogDescription className="space-y-2 text-xs text-zinc-400">
              {renomearPendente?.todasAsOpcoes && (
                <span className="block">
                  O nome do tipo, “{renomearPendente.nomeDoTipo}”, vai valer
                  para todas as opções deste produto. Os valores e o estoque de
                  cada uma ficam como estão.
                </span>
              )}
              {renomearPendente?.emPedidos && (
                <span className="block">
                  Os pedidos já feitos continuam mostrando, no painel e na conta
                  da cliente, o nome anterior.
                </span>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="mt-4 gap-2">
            <AlertDialogCancel className="min-h-11 rounded-xl border border-0 border-admin-border bg-white/5 px-4 py-2 text-xs font-bold text-zinc-400 hover:bg-white/10 hover:text-white">
              Não trocar
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => renomearPendente?.aplicar()}
              className="min-h-11 rounded-xl border-0 bg-red-600 px-4 py-2 text-xs font-bold text-white hover:bg-red-700"
            >
              Trocar o nome
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* C5.3 — o leitor só existe no DOM enquanto está aberto, e entra num
          OVERLAY FIXO acima dos modais desta tela (z-[120] vence o z-[110]
          do modal de categoria e o z-[100] do modal de variação). Sem isto o
          painel nasceria no fim do fluxo da página — fora da vista no alvo
          produto e ATRÁS do overlay do modal de variação, invisível e
          inclicável (achado BLOQUEIA da revisão em contexto limpo; o jsdom
          não faz empilhamento, por isso a prova é o teste estrutural do
          container). O `Suspense` segura o import dinâmico, com
          `fallback={null}` porque a abertura já é o clique do lojista. */}
      {leitorAberto !== null && (
        <div
          ref={camadaDoLeitorRef}
          role="dialog"
          aria-modal="true"
          aria-label="Ler o código de barras"
          tabIndex={-1}
          data-testid="container-do-leitor"
          className="fixed inset-0 z-[120] flex items-center justify-center bg-black/80 p-4"
        >
          <LimiteDePedaco pedacos={[LeitorDeCodigo]} aoFechar={fecharLeitor}>
            <Suspense fallback={null}>
              <LeitorDeCodigo
                aberto
                modo="unico"
                titulo="Ler o código de barras"
                dica="Aponte para o código da embalagem"
                aoLer={aoLerCodigoDeBarras}
                aoFechar={fecharLeitor}
              />
            </Suspense>
          </LimiteDePedaco>
        </div>
      )}
    </div>
  );
});

/**
 * Uma instância do formulário POR produto (`productId` na `key`). O painel
 * troca "novo" por "edição de p-1" na mesma view, sem desmontar: sem a `key`,
 * os estados de produto novo (formulário preenchido, `isLoading` falso, rascunho
 * já "checado") vazariam para a edição e a checagem de rascunho de edição
 * compararia com o formulário velho -- e apagaria o rascunho recém-movido.
 */
export const AdminProductFormView = React.memo(function AdminProductFormView(
  props: AdminProductFormViewProps,
) {
  return (
    <div data-produto-superficie="">
      <FormularioDoProduto key={props.productId ?? "novo"} {...props} />
    </div>
  );
});

interface VariantItemProps {
  readonly variant: ProductVariant;
  readonly onEdit: (v: ProductVariant) => void;
  readonly onDelete: (id: string) => void;
  readonly onToggleActive: (v: ProductVariant) => void;
}

const VariantItem = React.memo(function VariantItem({
  variant,
  onEdit,
  onDelete,
  onToggleActive,
}: VariantItemProps) {
  return (
    <div className="group relative flex flex-wrap items-center gap-3 rounded-[20px] border border-admin-border bg-admin-surface p-3">
      <div className="flex w-full min-w-0 items-center gap-3 pr-12">
        {variant.imageUrl && (
          <div className="h-16 w-12 shrink-0 overflow-hidden rounded-xl border border-admin-border">
            <LazyImage
              src={variant.imageUrl}
              alt={`${variant.name}: ${variant.value}`}
              className="size-full object-cover"
            />
          </div>
        )}
        <div className="min-w-0">
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <span
              data-testid="variante-cadastrada"
              className="min-w-0 break-words text-sm font-bold text-white"
            >
              {variant.name}: {variant.value}
            </span>
            {!variant.active && (
              <span className="rounded border border-admin-border bg-zinc-800 px-1.5 py-0.5 text-[11px] font-black uppercase text-zinc-500">
                Desligada
              </span>
            )}
            {variant.active && (
              <span className="text-xs text-emerald-300">Ativa</span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-black uppercase tracking-tighter text-zinc-500">
            <span className="flex items-center gap-1.5 rounded-md border border-admin-border bg-white/5 px-2 py-1">
              <Package className="size-3 text-zinc-400" />
              <span className="text-zinc-300">
                {Number.isFinite(variant.stockIncrement)
                  ? `${variant.stockIncrement} un.`
                  : "Estoque a preencher"}
              </span>
            </span>
            {/* `!= null`, não verdade: o 0 é um preço próprio (brinde) e
                `{0 && ...}` desenharia só o algarismo solto. */}
            {variant.priceOverride != null && (
              <span
                data-testid="preco-proprio-da-variacao"
                className={cn(
                  "flex items-center gap-1.5 rounded-md border px-2 py-1",
                  variant.priceOverride === 0
                    ? "border-amber-500/30 bg-amber-500/10 text-amber-400"
                    : "border-emerald-500/20 bg-emerald-500/10 text-emerald-500",
                )}
              >
                <DollarSign className="size-3" />
                {variant.priceOverride === 0
                  ? "R$ 0,00 — de graça na loja"
                  : formatCurrency(Number(variant.priceOverride))}
              </span>
            )}
          </div>
        </div>
      </div>
      <div className="flex w-full items-center gap-2">
        <button
          type="button"
          onClick={() => onEdit(variant)}
          aria-label={`Editar variação ${variant.value}`}
          className="absolute right-3 top-3 flex size-11 items-center justify-center rounded-2xl border border-solid border-admin-border bg-blue-400/10 text-blue-300"
        >
          <Edit2 className="size-3.5" />
        </button>
        <button
          type="button"
          onClick={() => onToggleActive(variant)}
          aria-label={`${variant.active ? "Desligar" : "Religar"} variação ${variant.value}`}
          title={
            variant.active
              ? "Desligar: deixa de aparecer na loja, volta quando religar"
              : "Religar: volta a aparecer na loja"
          }
          className={cn(
            "flex size-11 min-h-11 flex-1 items-center justify-center gap-2 rounded-2xl border border-solid border-admin-border bg-admin-raised px-2 text-xs font-bold",
            variant.active
              ? "text-zinc-300 hover:text-white"
              : "text-zinc-600 hover:text-white",
          )}
        >
          <Power className="size-4 shrink-0" />
          {variant.active ? "Desligar" : "Religar"}
        </button>
        <button
          type="button"
          onClick={() => onDelete(variant.id)}
          aria-label={`Excluir variação ${variant.value}`}
          className="flex size-11 min-h-11 flex-1 items-center justify-center gap-2 rounded-2xl border border-solid border-admin-border bg-admin-raised px-2 text-xs font-bold text-rose-300"
        >
          <Trash2 className="size-4 shrink-0" />
          Excluir variação
        </button>
      </div>
    </div>
  );
});
