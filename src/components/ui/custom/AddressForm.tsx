import { Button } from "@/components/ui/button";
import { LinkNaoSeiMeuCep } from "@/components/ui/custom/LinkNaoSeiMeuCep";
import { Switch } from "@/components/ui/switch";
import { useStore } from "@/contexts/StoreContext";
import type { ConfrontoDaEdicaoDoEndereco } from "@/hooks/useAddresses";
import { formatarCep, useBuscaCep } from "@/hooks/useBuscaCep";
import { sessionStorageSeguro } from "@/lib/armazenamento-seguro";
import { nomeTemConteudoVisivel } from "@/lib/nome-visivel";
import {
  type PassosDoEndereco,
  passosDoEndereco,
} from "@/lib/passos-do-endereco";
import {
  type BaseDoRascunhoDoEndereco,
  type CampoEditadoAMaoDoEndereco,
  type RascunhoDoEndereco,
  lerRascunhoDoEndereco,
  limparRascunhoDoEndereco,
  salvarRascunhoDoEndereco,
} from "@/lib/rascunho-do-endereco";
import { textoSemControlesDeDirecao } from "@/lib/texto-sem-controles-de-direcao";
import {
  normalizarUf,
  siglaDaUfColada,
  ufBrasileiraValida,
} from "@/lib/uf-brasileira";
import { cn } from "@/lib/utils";
import type { Address } from "@/types";
import { zodResolver } from "@hookform/resolvers/zod";
import { AlertCircle, Check, Loader2, Lock, MapPin, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import * as z from "zod";

// Tetos de tamanho (só no formulário, sem mexer no banco): impedem que uma
// conta grave megabytes num campo de endereço. Endereço ANTIGO já salvo acima
// do teto não trava em silêncio — ao salvar, o campo mostra o máximo.
// Os mesmos números estão escritos DENTRO do schema (o teste de dependências
// enxutas recorta só o corpo dele); o teste de tetos confere que batem.
const TETO_RUA = 200;
const TETO_COMPLEMENTO = 200;
const TETO_REFERENCIA = 200;
const TETO_NOME = 120;
const TETO_NUMERO = 20;

const addressSchema = z.object({
  // Recusar texto sem desenho mantém os valores válidos enviados como antes.
  name: z
    .string()
    .max(120, "Máximo de 120 caracteres")
    .refine(nomeTemConteudoVisivel, "Nome/Apelido é obrigatório"),
  // A máscara devolve "12345-67" para 7 dígitos — 8 CARACTERES contando o
  // hífen, o que passava num min(8) e gravava CEP incompleto como endereço
  // de entrega. O que valida CEP é a contagem de DÍGITOS: sempre 8.
  cep: z
    .string()
    .refine(
      (v) => v.replace(/\D/g, "").length === 8,
      "Digite os 8 números do CEP.",
    ),
  street: z
    .string()
    .max(200, "Máximo de 200 caracteres")
    .refine(nomeTemConteudoVisivel, "Logradouro é obrigatório"),
  number: z
    .string()
    .max(20, "Máximo de 20 caracteres")
    .refine(nomeTemConteudoVisivel, "Número é obrigatório"),
  complement: z
    .string()
    .max(200, "Máximo de 200 caracteres")
    .optional()
    .or(z.literal("")),
  neighborhood: z
    .string()
    .max(120, "Máximo de 120 caracteres")
    .refine(nomeTemConteudoVisivel, "Bairro é obrigatório"),
  city: z.string().refine(nomeTemConteudoVisivel, "Cidade é obrigatória"),
  state: z
    .string()
    .transform(normalizarUf)
    .refine((v) => v.trim().length > 0, "Estado é obrigatório")
    .refine((v) => !v.trim() || ufBrasileiraValida(v), "Estado inválido"),
  reference: z
    .string()
    .max(200, "Máximo de 200 caracteres")
    .optional()
    .or(z.literal("")),
  recipient_name: z
    .string()
    .max(120, "Máximo de 120 caracteres")
    .refine(nomeTemConteudoVisivel, "Nome do destinatário é obrigatório"),
  is_default: z.boolean(),
});

type AddressFormValues = z.infer<typeof addressSchema>;

// CEP, rua, bairro, cidade e UF são UM bloco só: um endereço do CEP de um lugar
// com a rua de outro não existe. Quando chega versão nova do mesmo endereço,
// ou a pessoa mexeu em algum campo do bloco (o bloco inteiro fica dela) ou não
// mexeu em nenhum (o bloco inteiro vem do servidor) — nunca metade de cada.
const BLOCO_DO_CEP: readonly string[] = [
  "cep",
  "street",
  "neighborhood",
  "city",
  "state",
];

// O endereço salvo, no formato do formulário (a única tradução, usada em toda
// aplicação do endereço ao formulário).
function valoresDoEndereco(a: Address): BaseDoRascunhoDoEndereco {
  return {
    name: a.name || "",
    cep: a.cep || "",
    street: a.street || "",
    number: a.number || "",
    complement: a.complement || "",
    neighborhood: a.neighborhood || "",
    city: a.city || "",
    state: a.state || "",
    reference: a.reference || "",
    recipient_name: a.recipient_name || "",
    is_default: !!a.is_default,
  };
}

// Dos dados já limpos, só o que difere da base: campo a campo, exceto o bloco
// do CEP (inteiro se qualquer parte mudou). `is_default` só existe em `limpos`
// quando a regra do principal já o liberou.
function soOQueMudou(
  valores: AddressFormValues,
  base: AddressFormValues,
  limpos: DadosDoFormularioDeEndereco,
  destinatarioEditado: boolean,
): AlteracoesDoEndereco {
  const agora = new Map(Object.entries(valores));
  const antes = new Map(Object.entries(base));
  const mexeu = (c: string) => agora.get(c) !== antes.get(c);
  const mexeuNoBloco = BLOCO_DO_CEP.some(mexeu);
  const mudouDeCep =
    formatarCep(valores.cep).limpo !== formatarCep(base.cep).limpo;
  return Object.fromEntries(
    Object.entries(limpos).filter(([c]) => {
      if (c === "is_default") return true;
      // Se o endereço salvo já tem destinatário e a pessoa não tocou nele,
      // não reenvia. Se o endereço salvo está sem destinatário, grava o nome
      // que aparece na tela.
      if (
        c === "recipient_name" &&
        !destinatarioEditado &&
        base.recipient_name.trim() !== ""
      ) {
        return false;
      }
      if (BLOCO_DO_CEP.includes(c)) return mexeuNoBloco;
      // O imóvel do CEP novo pode ter o mesmo número, ou não ter complemento.
      // Mesmo assim, os dois valores confirmados precisam ser gravados.
      if (mudouDeCep && (c === "number" || c === "complement")) return true;
      return mexeu(c);
    }),
  );
}

/**
 * O que o formulário entrega ao salvar. Em ENDEREÇO NOVO `is_default` vai
 * sempre; ao EDITAR só vai quando "Endereço principal" termina diferente
 * do valor aplicado (senão o valor guardado na abertura, já velho se outro
 * aparelho trocou o principal, devolveria a marca ao endereço errado).
 */
export type DadosDoFormularioDeEndereco = Omit<
  Address,
  "id" | "user_id" | "is_default"
> & { is_default?: boolean };

/**
 * Só o que a pessoa mudou em relação ao que a tela abriu (2º argumento do
 * `onSubmit`, só ao EDITAR). Campo intocado fica de fora: a tela pode estar
 * velha, e reenviá-lo desfaria a correção feita em outro aparelho. O bloco do
 * CEP vai inteiro se ela mexeu em qualquer parte dele; se o CEP mudou, o
 * número e o complemento do novo imóvel também vão. Quem grava uma edição
 * usa ISTO, não os dados completos do 1º argumento.
 */
export type AlteracoesDoEndereco = Partial<DadosDoFormularioDeEndereco>;

/**
 * Campos de endereço vindos do rascunho de visitante para pré-preencher um
 * CADASTRO NOVO. Separado de `initialData` (que é edição de um `Address` já
 * salvo no banco, com diff/conflito e aviso de edição).
 */
export interface EnderecoInicialDoRascunho {
  cep?: string;
  street?: string;
  number?: string;
  complement?: string;
  neighborhood?: string;
  city?: string;
  state?: string;
}

interface AddressFormProps {
  initialData?: Address;
  /**
   * Identidade da conta para isolar o rascunho em `sessionStorage` por
   * conta/convidado. Omitido ou `null` identifica visitante/convidado.
   */
  usuarioId?: string | null;
  /**
   * Id do endereço sendo editado (quando `initialData` ainda está carregando,
   * mantém a chave correta sem misturar com "novo").
   */
  enderecoId?: string | null;
  /**
   * Pré-preenchimento apenas para endereço NOVO (ignorado quando `initialData`
   * está presente — nunca aciona o fluxo de edição).
   */
  rascunhoInicial?: EnderecoInicialDoRascunho;
  onSubmit: (
    address: DadosDoFormularioDeEndereco,
    alteracoes?: AlteracoesDoEndereco,
    confronto?: ConfrontoDaEdicaoDoEndereco,
  ) => Promise<unknown>;
  onCancel: () => void;
  /**
   * Nome da conta de quem está comprando: já vem em "Quem vai receber" num
   * endereço novo (a pessoa só troca se for presente). Opcional — sem ele o
   * campo nasce vazio, como antes.
   */
  nomeDaConta?: string;
  /**
   * Cabeçalho da tela (barra de passos, rótulo, título), desenhado por quem
   * usa o formulário e renderizado no topo dele. Recebe os passos já
   * calculados com os valores VIVOS do formulário — o estado mora aqui, então
   * é por aqui que a tela de fora acompanha. Opcional: o checkout não passa.
   */
  cabecalho?: (passos: PassosDoEndereco) => React.ReactNode;
  /**
   * No computador o campo CEP deixa de esticar a coluna inteira (632 px para 9
   * caracteres). Só a tela de endereço da conta liga: a coluna do checkout já
   * é estreita, e ele não passa isto. Abaixo de 1024 px não muda nada.
   */
  cepCompacto?: boolean;
}

// Apelidos que viram botão. O valor gravado é o MESMO texto que a pessoa
// digitava antes ("Casa", "Trabalho"); qualquer outro apelido é "Outro".
const APELIDO_CASA = "Casa";
const APELIDO_TRABALHO = "Trabalho";
type EscolhaDeApelido = "Casa" | "Trabalho" | "Outro";

function valoresIniciaisParaNovo(
  rascunho: EnderecoInicialDoRascunho | undefined,
  nomePadrao: string,
): AddressFormValues {
  const cep = rascunho?.cep ? formatarCep(rascunho.cep).formatado : "";
  const state = rascunho?.state ? normalizarUf(rascunho.state) : "";
  return {
    name: APELIDO_CASA,
    cep,
    street: rascunho?.street || "",
    number: rascunho?.number || "",
    complement: rascunho?.complement || "",
    neighborhood: rascunho?.neighborhood || "",
    city: rascunho?.city || "",
    state,
    reference: "",
    recipient_name: nomePadrao,
    is_default: false,
  };
}

function valoresDoRascunho(
  rascunho: RascunhoDoEndereco,
): BaseDoRascunhoDoEndereco {
  return {
    name: rascunho.name,
    cep: rascunho.cep,
    street: rascunho.street,
    number: rascunho.number,
    complement: rascunho.complement,
    neighborhood: rascunho.neighborhood,
    city: rascunho.city,
    state: rascunho.state,
    reference: rascunho.reference,
    recipient_name: rascunho.recipient_name,
    is_default: rascunho.is_default,
  };
}

function calcularCamposPreservados(
  antesValores: BaseDoRascunhoDoEndereco,
  agoraValores: BaseDoRascunhoDoEndereco,
  novosValores: BaseDoRascunhoDoEndereco,
  destinatarioEditado: boolean,
): {
  guardados: (keyof BaseDoRascunhoDoEndereco)[];
  blocoMexido: boolean;
  mudouCepDoServidor: boolean;
} {
  const antes = new Map(Object.entries(antesValores));
  const agora = new Map(Object.entries(agoraValores));
  const campos = Object.keys(
    novosValores,
  ) as (keyof BaseDoRascunhoDoEndereco)[];
  // Mexido = difere da base (digitação OU busca de CEP). O bloco do CEP é um
  // só: mexeu em qualquer campo dele (até só a UF), o bloco inteiro é dela,
  // mesmo se a busca trouxe o mesmo texto de antes. Fora do bloco vale a regra
  // por campo, inclusive para o principal.
  const blocoMexido = BLOCO_DO_CEP.some((c) => agora.get(c) !== antes.get(c));
  const mudouCepDaBase =
    formatarCep(agoraValores.cep).limpo !== formatarCep(antesValores.cep).limpo;
  const mudouCepDoServidor =
    formatarCep(agoraValores.cep).limpo !== formatarCep(novosValores.cep).limpo;
  const blocoDeOutroCep = blocoMexido && (mudouCepDaBase || mudouCepDoServidor);
  const guardados = campos.filter((c) => {
    if (c === "recipient_name" && !destinatarioEditado) return false;
    if (BLOCO_DO_CEP.includes(c)) return blocoMexido;
    // Não ressuscita número/complemento de outro imóvel após a troca.
    if (blocoDeOutroCep && (c === "number" || c === "complement")) {
      return true;
    }
    return agora.get(c) !== antes.get(c);
  });
  return { guardados, blocoMexido, mudouCepDoServidor };
}

interface RestauracaoDoRascunho {
  valores: BaseDoRascunhoDoEndereco;
  originalDaEdicao?: Address;
  destinatarioEditado: boolean;
  apelidoOutro: boolean;
  camposAbertos: boolean;
  referenciaAberta: boolean;
  cepAssociado: string | null;
  camposEditadosAMao: CampoEditadoAMaoDoEndereco[];
}

function resolverRestauracaoDoRascunho(
  rascunho: RascunhoDoEndereco,
  initialData: Address | undefined,
  nomePadrao: string,
): RestauracaoDoRascunho | null {
  const agoraValores = valoresDoRascunho(rascunho);
  if (!initialData) {
    const cepLimpo = formatarCep(rascunho.cep).limpo;
    return {
      valores: {
        ...agoraValores,
        recipient_name:
          rascunho.recipient_name ||
          (!rascunho.destinatarioEditado ? nomePadrao : ""),
      },
      destinatarioEditado: rascunho.destinatarioEditado,
      apelidoOutro: rascunho.apelidoOutro,
      camposAbertos: rascunho.camposAbertos,
      referenciaAberta: rascunho.referenciaAberta || !!rascunho.reference,
      cepAssociado:
        rascunho.cepAssociado ?? (cepLimpo.length === 8 ? cepLimpo : null),
      camposEditadosAMao: rascunho.camposEditadosAMao,
    };
  }

  // Sem a versão base de onde o rascunho partiu não dá para separar o que a
  // cliente editou do que já envelheceu no banco: descarta o rascunho.
  if (!rascunho.base) return null;

  const novosValores = valoresDoEndereco(initialData);
  const { guardados, blocoMexido } = calcularCamposPreservados(
    rascunho.base,
    agoraValores,
    novosValores,
    rascunho.destinatarioEditado,
  );
  const preservados = new Set<string>(guardados);
  const destinatarioPreservado = preservados.has("recipient_name");
  const valoresMesclados: BaseDoRascunhoDoEndereco = {
    name: preservados.has("name") ? agoraValores.name : novosValores.name,
    cep: preservados.has("cep") ? agoraValores.cep : novosValores.cep,
    street: preservados.has("street")
      ? agoraValores.street
      : novosValores.street,
    number: preservados.has("number")
      ? agoraValores.number
      : novosValores.number,
    complement: preservados.has("complement")
      ? agoraValores.complement
      : novosValores.complement,
    neighborhood: preservados.has("neighborhood")
      ? agoraValores.neighborhood
      : novosValores.neighborhood,
    city: preservados.has("city") ? agoraValores.city : novosValores.city,
    state: preservados.has("state") ? agoraValores.state : novosValores.state,
    reference: preservados.has("reference")
      ? agoraValores.reference
      : novosValores.reference,
    recipient_name: destinatarioPreservado
      ? agoraValores.recipient_name
      : novosValores.recipient_name || nomePadrao,
    is_default: preservados.has("is_default")
      ? agoraValores.is_default
      : novosValores.is_default,
  };

  const cepMescladoLimpo = formatarCep(valoresMesclados.cep).limpo;
  const baseMap = new Map(Object.entries(rascunho.base));
  const novosMap = new Map(Object.entries(novosValores));
  const sobrepostos = new Set<string>(
    guardados.filter((c) => novosMap.get(c) !== baseMap.get(c)),
  );
  // Se algum campo mantido do rascunho (inclusive o bloco do CEP) também mudou
  // no banco desde `rascunho.base`, o original da edição preserva a base nesses
  // campos para o salvar acusar conflito em vez de desfazer o outro aparelho.
  const originalDaEdicao: Address =
    sobrepostos.size === 0
      ? initialData
      : {
          ...initialData,
          name: sobrepostos.has("name") ? rascunho.base.name : initialData.name,
          cep: sobrepostos.has("cep") ? rascunho.base.cep : initialData.cep,
          street: sobrepostos.has("street")
            ? rascunho.base.street
            : initialData.street,
          number: sobrepostos.has("number")
            ? rascunho.base.number
            : initialData.number,
          complement: sobrepostos.has("complement")
            ? rascunho.base.complement
            : initialData.complement,
          neighborhood: sobrepostos.has("neighborhood")
            ? rascunho.base.neighborhood
            : initialData.neighborhood,
          city: sobrepostos.has("city") ? rascunho.base.city : initialData.city,
          state: sobrepostos.has("state")
            ? rascunho.base.state
            : initialData.state,
          reference: sobrepostos.has("reference")
            ? rascunho.base.reference
            : initialData.reference,
          recipient_name: sobrepostos.has("recipient_name")
            ? rascunho.base.recipient_name
            : initialData.recipient_name,
          is_default: sobrepostos.has("is_default")
            ? rascunho.base.is_default
            : initialData.is_default,
        };
  const blocoMudouNoServidor = BLOCO_DO_CEP.some(
    (c) => novosMap.get(c) !== baseMap.get(c),
  );
  const cepAssociado = blocoMexido
    ? (rascunho.cepAssociado ??
      (cepMescladoLimpo.length === 8 ? cepMescladoLimpo : null))
    : cepMescladoLimpo.length === 8
      ? cepMescladoLimpo
      : null;
  const camposEditadosAMao = blocoMexido ? rascunho.camposEditadosAMao : [];
  const camposAbertos =
    blocoMexido || !blocoMudouNoServidor ? rascunho.camposAbertos : false;
  const abriuReferencia = rascunho.referenciaAberta && !rascunho.base.reference;
  const referenciaAberta =
    abriuReferencia ||
    !!valoresMesclados.reference ||
    (rascunho.referenciaAberta && preservados.has("reference"));

  return {
    valores: valoresMesclados,
    originalDaEdicao,
    destinatarioEditado: rascunho.destinatarioEditado && destinatarioPreservado,
    apelidoOutro:
      rascunho.apelidoOutro &&
      (preservados.has("name") || novosValores.name === rascunho.base.name),
    camposAbertos,
    referenciaAberta,
    cepAssociado,
    camposEditadosAMao,
  };
}

function lerRestauracaoDoRascunho(
  conta: string | null,
  alvo: string | null,
  initialData: Address | undefined,
  nomePadrao: string,
): RestauracaoDoRascunho | null {
  const armazenamento = sessionStorageSeguro();
  const rascunho = lerRascunhoDoEndereco(armazenamento, conta, alvo);
  if (!rascunho) return null;
  const restauracao = resolverRestauracaoDoRascunho(
    rascunho,
    initialData,
    nomePadrao,
  );
  if (!restauracao) {
    limparRascunhoDoEndereco(armazenamento, conta, alvo);
    return null;
  }
  return restauracao;
}

function valoresBaseParaComparacao(
  base: Address | undefined,
  rascunho: EnderecoInicialDoRascunho | undefined,
  nomePadrao: string,
): AddressFormValues {
  if (base) {
    return {
      ...valoresDoEndereco(base),
      name: base.name || APELIDO_CASA,
      recipient_name: base.recipient_name || nomePadrao,
    };
  }
  return valoresIniciaisParaNovo(rascunho, nomePadrao);
}

function baseParaSalvarRascunho(
  baseAplicada: Address,
  originalDaEdicao: Address | undefined,
  valoresAtuais: AddressFormValues,
): BaseDoRascunhoDoEndereco {
  const aplicada = valoresDoEndereco(baseAplicada);
  if (
    !originalDaEdicao ||
    originalDaEdicao === baseAplicada ||
    originalDaEdicao.id !== baseAplicada.id
  ) {
    return aplicada;
  }
  const original = valoresDoEndereco(originalDaEdicao);
  const blocoMudou =
    valoresAtuais.cep !== aplicada.cep ||
    valoresAtuais.street !== aplicada.street ||
    valoresAtuais.neighborhood !== aplicada.neighborhood ||
    valoresAtuais.city !== aplicada.city ||
    valoresAtuais.state !== aplicada.state;
  const mudouDeCep =
    formatarCep(valoresAtuais.cep).limpo !== formatarCep(aplicada.cep).limpo;
  return {
    name: valoresAtuais.name !== aplicada.name ? original.name : aplicada.name,
    cep: blocoMudou ? original.cep : aplicada.cep,
    street: blocoMudou ? original.street : aplicada.street,
    number:
      mudouDeCep || valoresAtuais.number !== aplicada.number
        ? original.number
        : aplicada.number,
    complement:
      mudouDeCep || (valoresAtuais.complement ?? "") !== aplicada.complement
        ? original.complement
        : aplicada.complement,
    neighborhood: blocoMudou ? original.neighborhood : aplicada.neighborhood,
    city: blocoMudou ? original.city : aplicada.city,
    state: blocoMudou ? original.state : aplicada.state,
    reference:
      (valoresAtuais.reference ?? "") !== aplicada.reference
        ? original.reference
        : aplicada.reference,
    recipient_name:
      valoresAtuais.recipient_name !== aplicada.recipient_name
        ? original.recipient_name
        : aplicada.recipient_name,
    is_default:
      valoresAtuais.is_default !== aplicada.is_default
        ? original.is_default
        : aplicada.is_default,
  };
}

function valoresDoFormularioIguais(
  a: AddressFormValues,
  b: AddressFormValues,
): boolean {
  return (
    a.name === b.name &&
    a.cep === b.cep &&
    a.street === b.street &&
    a.number === b.number &&
    (a.complement ?? "") === (b.complement ?? "") &&
    a.neighborhood === b.neighborhood &&
    a.city === b.city &&
    a.state === b.state &&
    (a.reference ?? "") === (b.reference ?? "") &&
    a.recipient_name === b.recipient_name &&
    a.is_default === b.is_default
  );
}

function temMudancaParaRascunho(
  valores: AddressFormValues,
  baseValores: AddressFormValues,
  destinatarioEditado: boolean,
  destinatarioBase: string,
  apelidoOutro: boolean,
  referenciaAberta: boolean,
  referenciaBaseAberta: boolean,
  base: Address | undefined,
): boolean {
  if (apelidoOutro) return true;
  if (referenciaAberta && !referenciaBaseAberta) return true;
  const nomeMudou = base
    ? valores.name !== (base.name || "") &&
      !(base.name === "" && valores.name === APELIDO_CASA)
    : valores.name !== baseValores.name;
  if (
    nomeMudou ||
    valores.cep !== baseValores.cep ||
    valores.street !== baseValores.street ||
    valores.number !== baseValores.number ||
    (valores.complement ?? "") !== (baseValores.complement ?? "") ||
    valores.neighborhood !== baseValores.neighborhood ||
    valores.city !== baseValores.city ||
    valores.state !== baseValores.state ||
    (valores.reference ?? "") !== (baseValores.reference ?? "") ||
    valores.is_default !== baseValores.is_default
  ) {
    return true;
  }
  return destinatarioEditado && valores.recipient_name !== destinatarioBase;
}

function escolhaDoApelido(
  nome: string,
  outroTravado: boolean,
): EscolhaDeApelido {
  if (outroTravado) return "Outro";
  const normalizado = nome.trim().toLowerCase();
  if (normalizado === "casa") return "Casa";
  if (normalizado === "trabalho") return "Trabalho";
  return normalizado === "" ? "Casa" : "Outro";
}

// "Sem número" grava a convenção que o resto da casa já lê (etiqueta do
// Melhor Envio usa 'S/N' quando o número falta).
const SEM_NUMERO = "S/N";

// Classes de campo — tokens do tema (claro/escuro e a cor da loja), nunca cor
// fixa. Os estados de erro e de "achado" usam vermelho/esmeralda com variante
// escura, o mesmo par que o resto do app já usa.
// Fonte do campo: 16 px no celular (`text-base`) — abaixo disso o Safari do
// iPhone dá zoom na tela quando o campo ganha foco e a barra de ação some —
// e os 15 px de sempre de `md` (768 px) para cima. Sem `maximum-scale`: o
// zoom do usuário continua livre.
// Linguagem "Tinta" (23/10/2026): foco em tinta (`foreground`), nunca na cor da
// loja (`primary`, que às vezes é amarela).
const CAMPO =
  "h-[52px] w-full rounded-[14px] border border-input bg-muted/40 px-3.5 text-base font-medium text-foreground outline-none transition-all placeholder:text-muted-foreground/60 focus:border-foreground focus:bg-background focus:ring-4 focus:ring-foreground/10 disabled:cursor-not-allowed disabled:opacity-60 md:text-[15px]";
const CAMPO_COM_ERRO =
  "border-red-300 bg-background ring-4 ring-red-500/10 dark:border-red-500/60";
const ROTULO =
  "mb-2 ml-0.5 flex items-baseline gap-2 text-[13px] font-semibold text-foreground";
// "opcional" e "da sua conta" ao lado do rótulo, em tom de apoio.
const ROTULO_APOIO = "font-medium not-italic text-muted-foreground";

function MensagemDeErro({
  id,
  children,
}: Readonly<{ id: string; children: React.ReactNode }>) {
  return (
    <p
      id={id}
      className="ml-0.5 mt-1.5 text-xs font-medium text-red-600 dark:text-red-400"
    >
      {children}
    </p>
  );
}

// Junta ["a rua", "o bairro"] em "a rua e o bairro" / "a rua, o bairro e a cidade".
function juntarComE(itens: string[]): string {
  if (itens.length <= 1) return itens.join("");
  return `${itens.slice(0, -1).join(", ")} e ${itens[itens.length - 1]}`;
}

export function AddressForm({
  initialData,
  usuarioId,
  enderecoId,
  rascunhoInicial,
  onSubmit,
  onCancel,
  nomeDaConta,
  cabecalho,
  cepCompacto,
}: Readonly<AddressFormProps>) {
  // `config` não decide mais a busca de CEP (vale para toda loja): a cobertura
  // de entrega decide para onde a loja entrega, nunca onde o cliente mora.
  const { isLoaded } = useStore();
  const [loading, setLoading] = useState(false);
  // Trava síncrona: dois toques no mesmo instante passam antes de `loading`
  // desabilitar o botão (mesma ideia do ReviewForm).
  const salvandoRef = useRef(false);

  const nomePadrao = nomeDaConta?.trim() ?? "";
  const contaDoRascunho = usuarioId ?? null;
  const alvoDoRascunho = initialData?.id ?? enderecoId ?? null;
  const rascunhoParaNovo = initialData ? undefined : rascunhoInicial;
  const rascunhoInicialRef = useRef(rascunhoParaNovo);
  // Lê uma única vez na montagem (sem tocar refs durante o render). Se
  // `enderecoId` veio sem `initialData` (carga tardia), espera `initialData`
  // chegar para não restaurar edição sem a base real do servidor.
  const [restauracaoNoMount] = useState<RestauracaoDoRascunho | null>(() =>
    !initialData && enderecoId
      ? null
      : lerRestauracaoDoRascunho(
          contaDoRascunho,
          alvoDoRascunho,
          initialData,
          nomePadrao,
        ),
  );

  const form = useForm<AddressFormValues>({
    resolver: zodResolver(addressSchema),
    defaultValues: restauracaoNoMount
      ? restauracaoNoMount.valores
      : initialData
        ? {
            ...valoresDoEndereco(initialData),
            name: initialData.name || APELIDO_CASA,
            recipient_name: initialData.recipient_name || nomePadrao,
          }
        : valoresIniciaisParaNovo(rascunhoParaNovo, nomePadrao),
  });

  const hasInitializedRef = useRef(false);
  const contaAplicadaRef = useRef<string | null>(contaDoRascunho);
  const rascunhoRestauradoNaAberturaRef = useRef(restauracaoNoMount !== null);
  const tentouRestaurarNaAberturaRef = useRef(!(!initialData && enderecoId));
  const initialDataDaRestauracaoNoMountRef = useRef<Address | undefined>(
    restauracaoNoMount ? initialData : undefined,
  );
  const originalDaRestauracaoNoMountRef = useRef<Address | undefined>(
    restauracaoNoMount?.originalDaEdicao,
  );
  const acabouDeResetarRef = useRef(restauracaoNoMount !== null);
  const valoresSalvosRef = useRef<AddressFormValues | null>(null);
  const destinatarioEditadoRef = useRef(
    restauracaoNoMount?.destinatarioEditado ?? false,
  );
  // Guarda o endereço já aplicado ao formulário. A EDIÇÃO pode chegar
  // DEPOIS do mount: sem cache local de endereços, o fetch do pai ainda
  // corria quando isLoaded subiu, o reset único travou os campos vazios e o
  // "Editar Endereço" nascia em branco — salvar por cima redigitado
  // sobrescrevia o endereço real. Chegou endereço DIFERENTE do aplicado,
  // o formulário se preenche.
  const initialDataAplicadoRef = useRef<Address | undefined>(undefined);
  // A releitura de fundo pode preencher campos intocados, mas não pode mudar
  // a versão em que um rascunho já começou a ser escrito.
  const originalDaEdicaoRef = useRef<Address | undefined>(
    restauracaoNoMount?.originalDaEdicao,
  );

  // A quem os campos de endereço ATUALMENTE pertencem: o CEP do
  // `initialData` (edição), o CEP completo do rascunho inicial, ou o último
  // CEP cuja busca foi aplicada — mesmo em cadastro novo, depois da primeira
  // busca bem-sucedida. Antes disso, o preenchimento à mão pode ser a única
  // origem conhecida dos valores.
  const cepLimpoDoRascunhoInicial = rascunhoParaNovo?.cep
    ? formatarCep(rascunhoParaNovo.cep).limpo
    : "";
  const cepAssociadoRef = useRef<string | null>(
    restauracaoNoMount
      ? restauracaoNoMount.cepAssociado
      : initialData?.cep
        ? formatarCep(initialData.cep).limpo
        : cepLimpoDoRascunhoInicial.length === 8
          ? cepLimpoDoRascunhoInicial
          : null,
  );
  // CEP da busca que está em voo agora, gravado pelo `onChange` do campo
  // ANTES de chamar `buscarCep` — é com ele que o callback abaixo sabe qual
  // CEP a resposta corrente descreve (o hook já garante, pela guarda de
  // sequência de #184, que só a busca mais nova chama este callback).
  const cepEmBuscaRef = useRef<string>("");
  // CEP que estava no campo quando a pessoa preencheu rua, bairro, cidade ou UF
  // À MÃO (a busca não deu o endereço, e `cepAssociadoRef` só aprende CEP de
  // busca que achou). É o "dono" do que ela digitou: sem ele, trocar o CEP com
  // a busca falhando de novo salvava o endereço do CEP antigo no CEP novo.
  const cepDoPreenchimentoAMaoRef = useRef<string | null>(null);
  const marcarPreenchimentoAMao = () => {
    const limpo = formatarCep(form.getValues("cep")).limpo;
    if (limpo.length === 8) cepDoPreenchimentoAMaoRef.current = limpo;
  };
  // Rua, bairro, cidade e UF que a pessoa digitou à mão para o CEP atual.
  // Apagar e digitar de novo o MESMO CEP refaz a busca, e a resposta não pode
  // escrever por cima do que ela corrigiu (o checkout de convidado faz igual).
  // Esvazia quando o CEP muda de verdade: o que ela digitou valia para o CEP anterior.
  const camposEditadosAMaoRef = useRef(
    new Set<CampoEditadoAMaoDoEndereco>(
      restauracaoNoMount?.camposEditadosAMao ?? [],
    ),
  );
  const escreverCampoDoCep = (
    campo: CampoEditadoAMaoDoEndereco,
    valor: string,
  ) => {
    if (
      camposEditadosAMaoRef.current.has(campo) &&
      form.getValues(campo).trim() !== ""
    ) {
      return;
    }
    form.setValue(campo, valor, { shouldValidate: true });
  };

  // Escolha "Outro" do apelido, travada: a pessoa que escolheu Outro e digita
  // "Casa" no campo não pode ver a escolha pular sozinha para o botão Casa.
  const [apelidoOutro, setApelidoOutro] = useState(
    restauracaoNoMount?.apelidoOutro ?? false,
  );
  // Os campos de rua/bairro/cidade/UF ficam abertos (e abertos ficam enquanto
  // a pessoa os preenche): sem a trava, completar o último campo faltante
  // trocava os campos pelo cartão no meio da digitação.
  const [camposAbertos, setCamposAbertos] = useState(
    restauracaoNoMount?.camposAbertos ?? false,
  );
  // O selo "Achado pelo CEP" só vale se o CEP trouxe rua E bairro: num CEP de
  // cidade inteira a rua é da própria pessoa, e o selo mentiria.
  const [cepTrouxeRuaEBairro, setCepTrouxeRuaEBairro] = useState(false);
  const [referenciaAberta, setReferenciaAberta] = useState(
    restauracaoNoMount
      ? restauracaoNoMount.referenciaAberta
      : !!initialData?.reference,
  );
  const focarReferenciaAoAbrirRef = useRef(false);

  // Corrida, timeout e abort no desmonte ficam por conta do hook (#184,
  // #185, #186). Aqui: campo que o ViaCEP devolveu, escreve o valor dele;
  // campo que o ViaCEP NÃO devolveu (string vazia, CEP de localidade única)
  // só é limpo se ele pertencia a um CEP DIFERENTE do que acabou de
  // responder — um campo digitado à mão para o CEP que continua o mesmo não
  // se apaga. O aviso do desfecho mora na tela (`avisarPorToast: false`).
  const {
    buscando: buscandoCep,
    buscar: buscarCep,
    resultado: resultadoCep,
    limpar: limparResultadoCep,
  } = useBuscaCep(
    (endereco) => {
      const cepDaResposta = cepEmBuscaRef.current;
      // A resposta só escreve se ainda descreve o CEP que está no campo: a
      // busca pode ter ficado para trás se o CEP mudou por outro caminho (a
      // versão nova do endereço chegando do servidor) enquanto ela corria.
      if (formatarCep(form.getValues("cep")).limpo !== cepDaResposta) return;
      const donoDosCampos =
        cepDoPreenchimentoAMaoRef.current ?? cepAssociadoRef.current;
      const eraDeOutroCep =
        donoDosCampos !== null && donoDosCampos !== cepDaResposta;

      if (endereco.logradouro) {
        escreverCampoDoCep("street", endereco.logradouro);
      } else if (eraDeOutroCep) {
        escreverCampoDoCep("street", "");
      }
      if (endereco.bairro) {
        escreverCampoDoCep("neighborhood", endereco.bairro);
      } else if (eraDeOutroCep) {
        escreverCampoDoCep("neighborhood", "");
      }
      if (endereco.localidade) escreverCampoDoCep("city", endereco.localidade);
      if (endereco.uf) escreverCampoDoCep("state", endereco.uf);

      cepAssociadoRef.current = cepDaResposta;
      cepDoPreenchimentoAMaoRef.current = null;
      setCepTrouxeRuaEBairro(!!(endereco.logradouro && endereco.bairro));
    },
    { avisarPorToast: false },
  );

  useEffect(() => {
    const aplicarRestauracao = (restauracao: RestauracaoDoRascunho) => {
      originalDaEdicaoRef.current = restauracao.originalDaEdicao;
      destinatarioEditadoRef.current = restauracao.destinatarioEditado;
      cepAssociadoRef.current = restauracao.cepAssociado;
      cepDoPreenchimentoAMaoRef.current = null;
      cepEmBuscaRef.current = "";
      camposEditadosAMaoRef.current = new Set(restauracao.camposEditadosAMao);
      setApelidoOutro(restauracao.apelidoOutro);
      setCamposAbertos(restauracao.camposAbertos);
      setReferenciaAberta(restauracao.referenciaAberta);
      acabouDeResetarRef.current = true;
      form.reset(restauracao.valores);
    };

    if (contaAplicadaRef.current !== contaDoRascunho) {
      contaAplicadaRef.current = contaDoRascunho;
      valoresSalvosRef.current = null;
      initialDataAplicadoRef.current = initialData;
      originalDaEdicaoRef.current = initialData;
      tentouRestaurarNaAberturaRef.current = !(!initialData && enderecoId);
      const restauracaoDaNovaConta =
        !initialData && enderecoId
          ? null
          : lerRestauracaoDoRascunho(
              contaDoRascunho,
              alvoDoRascunho,
              initialData,
              nomePadrao,
            );
      rascunhoRestauradoNaAberturaRef.current = restauracaoDaNovaConta !== null;
      initialDataDaRestauracaoNoMountRef.current = restauracaoDaNovaConta
        ? initialData
        : undefined;
      originalDaRestauracaoNoMountRef.current =
        restauracaoDaNovaConta?.originalDaEdicao;
      hasInitializedRef.current = isLoaded;
      if (restauracaoDaNovaConta) {
        aplicarRestauracao(restauracaoDaNovaConta);
        return;
      }
      if (initialData) {
        destinatarioEditadoRef.current = false;
        cepAssociadoRef.current = initialData.cep
          ? formatarCep(initialData.cep).limpo
          : null;
        cepDoPreenchimentoAMaoRef.current = null;
        cepEmBuscaRef.current = "";
        camposEditadosAMaoRef.current.clear();
        setCamposAbertos(false);
        setReferenciaAberta(!!initialData.reference);
        setApelidoOutro(false);
        acabouDeResetarRef.current = true;
        form.reset(valoresDoEndereco(initialData));
      } else {
        const rascunho = rascunhoInicialRef.current;
        const cepLimpo = rascunho?.cep ? formatarCep(rascunho.cep).limpo : "";
        destinatarioEditadoRef.current = false;
        cepAssociadoRef.current = cepLimpo.length === 8 ? cepLimpo : null;
        cepDoPreenchimentoAMaoRef.current = null;
        cepEmBuscaRef.current = "";
        camposEditadosAMaoRef.current.clear();
        setCamposAbertos(false);
        setReferenciaAberta(false);
        setApelidoOutro(false);
        acabouDeResetarRef.current = true;
        form.reset(valoresIniciaisParaNovo(rascunho, nomePadrao));
      }
      return;
    }

    if (isLoaded && !hasInitializedRef.current) {
      hasInitializedRef.current = true;
      // Rascunho restaurado na montagem já preencheu os campos contra a versão
      // que estava no mount; se `initialData` não mudou desde então, não reseta.
      // Se chegou versão mais nova (ou outro endereço) antes de `isLoaded`
      // subir, segue para os ramos abaixo reconciliar sem perder o rascunho.
      if (rascunhoRestauradoNaAberturaRef.current) {
        const baseDoMount = initialDataDaRestauracaoNoMountRef.current;
        initialDataAplicadoRef.current = baseDoMount;
        originalDaEdicaoRef.current =
          originalDaRestauracaoNoMountRef.current ?? baseDoMount;
        if (initialData === baseDoMount) {
          return;
        }
      } else {
        initialDataAplicadoRef.current = initialData;
        originalDaEdicaoRef.current = initialData;
        if (initialData && !tentouRestaurarNaAberturaRef.current) {
          tentouRestaurarNaAberturaRef.current = true;
          const restauracao = lerRestauracaoDoRascunho(
            contaDoRascunho,
            initialData.id,
            initialData,
            nomePadrao,
          );
          if (restauracao) {
            aplicarRestauracao(restauracao);
            return;
          }
        }
        const rascunho = initialData ? undefined : rascunhoInicialRef.current;
        const cepLimpoDoRascunho = rascunho?.cep
          ? formatarCep(rascunho.cep).limpo
          : "";
        if (initialData) {
          cepAssociadoRef.current = initialData.cep
            ? formatarCep(initialData.cep).limpo
            : null;
          cepDoPreenchimentoAMaoRef.current = null;
          acabouDeResetarRef.current = true;
          form.reset(valoresDoEndereco(initialData));
        } else {
          if (!cepEmBuscaRef.current) {
            cepAssociadoRef.current =
              cepLimpoDoRascunho.length === 8 ? cepLimpoDoRascunho : null;
          }
          cepDoPreenchimentoAMaoRef.current = null;
          // A cobertura de entrega da loja decide para onde ela entrega,
          // nunca onde o cliente mora — por isso o `isNational` que existia
          // aqui saiu dos três campos de endereço do cliente.
          // `keepDirtyValues`: a pessoa pode ter começado a digitar antes de
          // isLoaded subir (rede lenta, sem cache da loja) — o reset só dá o
          // padrão ao que ela ainda não tocou.
          acabouDeResetarRef.current = true;
          form.reset(valoresIniciaisParaNovo(rascunho, nomePadrao), {
            keepDirtyValues: true,
          });
        }
        return;
      }
    }
    if (
      hasInitializedRef.current &&
      initialData &&
      initialData.id !== initialDataAplicadoRef.current?.id
    ) {
      valoresSalvosRef.current = null;
      initialDataAplicadoRef.current = initialData;
      originalDaEdicaoRef.current = initialData;
      const restauracaoDoEndereco = lerRestauracaoDoRascunho(
        contaDoRascunho,
        initialData.id,
        initialData,
        nomePadrao,
      );
      if (restauracaoDoEndereco) {
        aplicarRestauracao(restauracaoDoEndereco);
        return;
      }
      destinatarioEditadoRef.current = false;
      cepAssociadoRef.current = initialData.cep
        ? formatarCep(initialData.cep).limpo
        : null;
      cepDoPreenchimentoAMaoRef.current = null;
      cepEmBuscaRef.current = "";
      camposEditadosAMaoRef.current.clear();
      setCamposAbertos(false);
      setReferenciaAberta(!!initialData.reference);
      setApelidoOutro(false);
      acabouDeResetarRef.current = true;
      form.reset(valoresDoEndereco(initialData));
      return;
    }
    if (
      hasInitializedRef.current &&
      !initialData &&
      initialDataAplicadoRef.current
    ) {
      valoresSalvosRef.current = null;
      initialDataAplicadoRef.current = undefined;
      originalDaEdicaoRef.current = undefined;
      const restauracaoDeNovo = lerRestauracaoDoRascunho(
        contaDoRascunho,
        null,
        undefined,
        nomePadrao,
      );
      if (restauracaoDeNovo) {
        aplicarRestauracao(restauracaoDeNovo);
        return;
      }
      const rascunho = rascunhoInicialRef.current;
      const cepLimpo = rascunho?.cep ? formatarCep(rascunho.cep).limpo : "";
      destinatarioEditadoRef.current = false;
      cepAssociadoRef.current = cepLimpo.length === 8 ? cepLimpo : null;
      cepDoPreenchimentoAMaoRef.current = null;
      cepEmBuscaRef.current = "";
      camposEditadosAMaoRef.current.clear();
      setCamposAbertos(false);
      setReferenciaAberta(false);
      setApelidoOutro(false);
      acabouDeResetarRef.current = true;
      form.reset(valoresIniciaisParaNovo(rascunho, nomePadrao));
      return;
    }
    // MESMO endereço, conteúdo NOVO (outro aparelho corrigiu e a releitura
    // chegou com o formulário já aberto): só os campos que a pessoa ainda não
    // mexeu recebem o valor novo. Sem isto, salvar mandava de volta, por cima
    // da correção, o valor velho dos campos que ela nem tocou.
    const aplicado = initialDataAplicadoRef.current;
    if (
      hasInitializedRef.current &&
      initialData &&
      aplicado &&
      initialData.id === aplicado.id
    ) {
      const antesValores = valoresDoEndereco(aplicado);
      const novosValores = valoresDoEndereco(initialData);
      const antes = new Map(Object.entries(antesValores));
      if (Object.entries(novosValores).every(([c, v]) => antes.get(c) === v))
        return;
      const agoraBruto = form.getValues();
      const agoraValores: BaseDoRascunhoDoEndereco = {
        ...agoraBruto,
        complement: agoraBruto.complement ?? "",
        reference: agoraBruto.reference ?? "",
      };
      const agora = new Map(Object.entries(agoraValores));
      const { guardados, blocoMexido, mudouCepDoServidor } =
        calcularCamposPreservados(
          antesValores,
          agoraValores,
          novosValores,
          destinatarioEditadoRef.current,
        );
      initialDataAplicadoRef.current = initialData;
      if (guardados.length === 0) originalDaEdicaoRef.current = initialData;
      if (!blocoMexido) {
        if (mudouCepDoServidor) {
          cepEmBuscaRef.current = "";
          cepDoPreenchimentoAMaoRef.current = null;
          camposEditadosAMaoRef.current.clear();
        }
        cepAssociadoRef.current = initialData.cep
          ? formatarCep(initialData.cep).limpo
          : null;
      }
      if (initialData.reference) setReferenciaAberta(true);
      acabouDeResetarRef.current = true;
      form.reset(novosValores);
      if (!destinatarioEditadoRef.current && !novosValores.recipient_name) {
        form.setValue("recipient_name", nomePadrao);
      }
      for (const c of guardados) {
        form.setValue(c, agora.get(c) as never, {
          shouldDirty: true,
        });
      }
    }
  }, [
    isLoaded,
    initialData,
    form,
    nomePadrao,
    contaDoRascunho,
    alvoDoRascunho,
    enderecoId,
  ]);

  // O nome da conta pode chegar DEPOIS do mount (perfil ainda carregando):
  // só preenche se "Quem vai receber" ainda estiver vazio — nunca por cima do
  // que a pessoa digitou nem do destinatário de um endereço salvo.
  useEffect(() => {
    if (
      nomePadrao &&
      !destinatarioEditadoRef.current &&
      !form.getValues("recipient_name")
    ) {
      form.setValue("recipient_name", nomePadrao);
    }
  }, [nomePadrao, form]);

  const [
    cepAtual,
    rua,
    bairro,
    cidade,
    uf,
    apelido,
    numero,
    complementoAtual,
    referencia,
    recebedor,
    principalAtual,
  ] = form.watch([
    "cep",
    "street",
    "neighborhood",
    "city",
    "state",
    "name",
    "number",
    "complement",
    "reference",
    "recipient_name",
    "is_default",
  ]);

  // Guarda o rascunho em sessionStorage (por conta/convidado e por endereço)
  // sempre que o conteúdo difere da base limpa; voltar ao estado inicial limpa.
  useEffect(() => {
    if (acabouDeResetarRef.current) {
      acabouDeResetarRef.current = false;
      return;
    }
    if (!initialData && enderecoId) return;

    const valoresAtuais: AddressFormValues = {
      name: apelido,
      cep: cepAtual,
      street: rua,
      number: numero,
      complement: complementoAtual ?? "",
      neighborhood: bairro,
      city: cidade,
      state: uf,
      reference: referencia ?? "",
      recipient_name: recebedor,
      is_default: principalAtual,
    };

    if (valoresSalvosRef.current) {
      if (valoresDoFormularioIguais(valoresAtuais, valoresSalvosRef.current)) {
        return;
      }
      valoresSalvosRef.current = null;
    }

    const aplicado = initialDataAplicadoRef.current;
    const base = aplicado?.id === initialData?.id ? aplicado : initialData;
    const rascunhoBase = base ? undefined : rascunhoInicialRef.current;
    const valoresBase = valoresBaseParaComparacao(
      base,
      rascunhoBase,
      nomePadrao,
    );
    const destinatarioBase = base ? base.recipient_name || "" : nomePadrao;
    const referenciaBaseAberta = !!base?.reference;
    const alvo = base?.id ?? alvoDoRascunho;
    const armazenamento = sessionStorageSeguro();
    if (
      !temMudancaParaRascunho(
        valoresAtuais,
        valoresBase,
        destinatarioEditadoRef.current,
        destinatarioBase,
        apelidoOutro,
        referenciaAberta,
        referenciaBaseAberta,
        base,
      )
    ) {
      limparRascunhoDoEndereco(armazenamento, contaDoRascunho, alvo);
      return;
    }
    salvarRascunhoDoEndereco(armazenamento, contaDoRascunho, alvo, {
      name: valoresAtuais.name,
      cep: valoresAtuais.cep,
      street: valoresAtuais.street,
      number: valoresAtuais.number,
      complement: valoresAtuais.complement ?? "",
      neighborhood: valoresAtuais.neighborhood,
      city: valoresAtuais.city,
      state: valoresAtuais.state,
      reference: valoresAtuais.reference ?? "",
      recipient_name: valoresAtuais.recipient_name,
      is_default: valoresAtuais.is_default,
      destinatarioEditado: destinatarioEditadoRef.current,
      apelidoOutro,
      camposAbertos,
      referenciaAberta,
      cepAssociado:
        cepDoPreenchimentoAMaoRef.current ?? cepAssociadoRef.current,
      camposEditadosAMao: Array.from(camposEditadosAMaoRef.current),
      ...(base
        ? {
            base: baseParaSalvarRascunho(
              base,
              originalDaEdicaoRef.current,
              valoresAtuais,
            ),
          }
        : {}),
    });
  }, [
    initialData,
    enderecoId,
    nomePadrao,
    contaDoRascunho,
    alvoDoRascunho,
    cepAtual,
    rua,
    bairro,
    cidade,
    uf,
    apelido,
    numero,
    complementoAtual,
    referencia,
    recebedor,
    principalAtual,
    apelidoOutro,
    camposAbertos,
    referenciaAberta,
  ]);
  const [editandoUf, setEditandoUf] = useState(false);
  const erros = editandoUf
    ? { ...form.formState.errors, state: undefined }
    : form.formState.errors;
  const campoUf = form.register("state", {
    onChange: () => {
      setEditandoUf(true);
      camposEditadosAMaoRef.current.add("state");
      marcarPreenchimentoAMao();
    },
  });

  const cepPronto = cepAtual.replace(/\D/g, "").length === 8;
  const enderecoCompleto = !!(rua && bairro && cidade && uf);
  const temErroNoEndereco = !!(
    erros.street ||
    erros.neighborhood ||
    erros.city ||
    erros.state
  );
  const buscaDeuCerto = resultadoCep === null || resultadoCep.tipo === "achou";

  // Quatro momentos da tela. Antes do 8º dígito só existe o CEP; com o
  // endereço completo (achado, ou já salvo numa edição) ele vira cartão; em
  // qualquer outro caso — CEP que a busca não achou, CEP de cidade inteira
  // sem rua, "Editar" — os campos abrem. A pessoa nunca fica sem caminho.
  const mostrarCartao =
    cepPronto &&
    !buscandoCep &&
    enderecoCompleto &&
    buscaDeuCerto &&
    !camposAbertos &&
    !temErroNoEndereco;
  const mostrarCampos = cepPronto && !buscandoCep && !mostrarCartao;
  const mostrarResto = cepPronto && !buscandoCep;

  // Trava os campos abertos assim que eles abrem por falta de dado (ver
  // `camposAbertos`). Não fecha sozinho: só uma busca nova (abaixo) fecha.
  useEffect(() => {
    if (mostrarCampos) setCamposAbertos(true);
  }, [mostrarCampos]);

  // A busca não achou o CEP: o que estava nos campos pertencia a OUTRO CEP
  // (o da busca anterior, o do endereço em edição, ou aquele em que a pessoa
  // preencheu à mão) e não pode seguir misturado com o CEP novo. Sem dono
  // nenhum (`null` nos dois): o que ela digitou antes de qualquer CEP fica —
  // o mesmo critério do callback acima.
  useEffect(() => {
    if (!resultadoCep || resultadoCep.tipo === "achou") return;
    const cepDaBusca = cepEmBuscaRef.current;
    // Mesma guarda da resposta "achou": o aviso de uma busca que já não
    // descreve o CEP do campo não limpa o endereço de outro CEP.
    if (formatarCep(form.getValues("cep")).limpo !== cepDaBusca) return;
    const donoDosCampos =
      cepDoPreenchimentoAMaoRef.current ?? cepAssociadoRef.current;
    if (donoDosCampos !== null && donoDosCampos !== cepDaBusca) {
      for (const campo of [
        "street",
        "neighborhood",
        "city",
        "state",
      ] as const) {
        form.setValue(campo, "");
      }
      cepAssociadoRef.current = null;
      cepDoPreenchimentoAMaoRef.current = null;
    }
  }, [resultadoCep, form]);

  // Achou: a pessoa só tem um campo para preencher — leva o cursor até ele.
  // CEP achado mas incompleto: leva ao primeiro campo que falta.
  const jaFocouNaBuscaRef = useRef<unknown>(null);
  useEffect(() => {
    if (resultadoCep?.tipo !== "achou" || !mostrarResto) return;
    if (jaFocouNaBuscaRef.current === resultadoCep) return;
    jaFocouNaBuscaRef.current = resultadoCep;
    if (mostrarCartao) form.setFocus("number");
    else if (!rua) form.setFocus("street");
    else if (!bairro) form.setFocus("neighborhood");
  }, [resultadoCep, mostrarResto, mostrarCartao, rua, bairro, form]);

  useEffect(() => {
    if (!referenciaAberta || !focarReferenciaAoAbrirRef.current) return;
    focarReferenciaAoAbrirRef.current = false;
    form.setFocus("reference");
  }, [referenciaAberta, form]);

  const handleSubmit = async (values: AddressFormValues) => {
    if (salvandoRef.current) return;
    salvandoRef.current = true;
    setLoading(true);
    try {
      // Base: o endereço aplicado ou, antes da inicialização, aquele que já
      // preencheu os valores iniciais. Endereço novo não tem base.
      const aplicado = initialDataAplicadoRef.current;
      const base = aplicado?.id === initialData?.id ? aplicado : initialData;
      const complemento = textoSemControlesDeDirecao(values.complement ?? "");
      const referencia = textoSemControlesDeDirecao(values.reference ?? "");
      const cleanData: DadosDoFormularioDeEndereco = {
        name: textoSemControlesDeDirecao(values.name),
        cep: values.cep,
        street: textoSemControlesDeDirecao(values.street),
        number: textoSemControlesDeDirecao(values.number),
        complement: nomeTemConteudoVisivel(complemento)
          ? complemento.trim()
          : "",
        neighborhood: textoSemControlesDeDirecao(values.neighborhood),
        city: textoSemControlesDeDirecao(values.city),
        // UF vai para a etiqueta do Melhor Envio: sempre em maiúsculas.
        state: values.state.toUpperCase(),
        // Dois toques que voltam ao valor aplicado não são uma nova escolha
        // e não devem desfazer a marca escolhida em outro aparelho.
        ...(!base || values.is_default !== !!base.is_default
          ? { is_default: values.is_default }
          : {}),
        reference: nomeTemConteudoVisivel(referencia) ? referencia.trim() : "",
        recipient_name: textoSemControlesDeDirecao(values.recipient_name),
      };
      const contaEnvio = contaDoRascunho;
      const alvoEnvio = base?.id ?? alvoDoRascunho;
      const resultado = base
        ? await onSubmit(
            cleanData,
            soOQueMudou(
              values,
              valoresDoEndereco(base),
              cleanData,
              destinatarioEditadoRef.current,
            ),
            {
              original:
                originalDaEdicaoRef.current?.id === base.id
                  ? originalDaEdicaoRef.current
                  : base,
              aoConflitar: (atual) => {
                if (initialDataAplicadoRef.current?.id !== atual.id) return;
                initialDataAplicadoRef.current = atual;
                originalDaEdicaoRef.current = atual;
                destinatarioEditadoRef.current = false;
                cepAssociadoRef.current = formatarCep(atual.cep).limpo;
                cepDoPreenchimentoAMaoRef.current = null;
                cepEmBuscaRef.current = "";
                camposEditadosAMaoRef.current.clear();
                setCamposAbertos(false);
                setReferenciaAberta(!!atual.reference);
                setApelidoOutro(false);
                limparRascunhoDoEndereco(
                  sessionStorageSeguro(),
                  contaEnvio,
                  atual.id,
                );
                form.reset(valoresDoEndereco(atual));
              },
            },
          )
        : await onSubmit(cleanData);
      if (resultado !== false) {
        valoresSalvosRef.current = { ...values };
        limparRascunhoDoEndereco(sessionStorageSeguro(), contaEnvio, alvoEnvio);
      }
    } catch (error) {
      console.error("Submit error:", error);
    } finally {
      salvandoRef.current = false;
      setLoading(false);
    }
  };

  // Aviso do CEP, dentro da tela (era toast). Uma frase por situação, e o que
  // falta quando o CEP veio sem rua/bairro.
  const faltaNoCep = [
    !rua && "a rua",
    !bairro && "o bairro",
    !cidade && "a cidade",
    !uf && "o estado",
  ].filter((x): x is string => typeof x === "string");
  let avisoDoCep: { tom: "mudo" | "erro" | "atencao"; texto: string } | null =
    null;
  if (buscandoCep) {
    avisoDoCep = { tom: "mudo", texto: "Procurando o endereço deste CEP…" };
  } else if (erros.cep) {
    avisoDoCep = {
      tom: "erro",
      texto: erros.cep.message ?? "Digite os 8 números do CEP.",
    };
  } else if (resultadoCep?.tipo === "naoEncontrado") {
    avisoDoCep = {
      tom: "erro",
      texto:
        "Não achamos este CEP. Confira os números ou preencha o endereço abaixo.",
    };
  } else if (resultadoCep?.tipo === "demorou") {
    avisoDoCep = {
      tom: "erro",
      texto:
        "A busca demorou demais. Confira o CEP ou preencha o endereço abaixo.",
    };
  } else if (resultadoCep?.tipo === "indisponivel") {
    avisoDoCep = {
      tom: "erro",
      texto: "Não deu para buscar o CEP agora. Preencha o endereço abaixo.",
    };
  } else if (resultadoCep?.tipo === "achou" && faltaNoCep.length > 0) {
    avisoDoCep = {
      tom: "atencao",
      texto: `Este CEP não informa ${juntarComE(faltaNoCep)}. Preencha abaixo.`,
    };
  }
  const cepComProblema =
    avisoDoCep?.tom === "erro" ||
    (resultadoCep !== null && resultadoCep.tipo !== "achou");
  const cepAchado = resultadoCep?.tipo === "achou" && !cepComProblema;

  const escolhaApelido = escolhaDoApelido(apelido, apelidoOutro);
  const semNumero = numero.trim().toUpperCase() === SEM_NUMERO;
  const nomeVemDaConta = !!nomePadrao && recebedor.trim() === nomePadrao;
  const passos = passosDoEndereco({
    cep: cepAtual,
    rua,
    bairro,
    cidade,
    uf,
    numero,
    recebedor,
  });

  return (
    <form
      onSubmit={(e) => {
        setEditandoUf(false);
        return form.handleSubmit(handleSubmit)(e);
      }}
      className="flex flex-1 flex-col gap-4"
      noValidate
    >
      {cabecalho?.(passos)}

      {/* CEP — grande, primeiro, o único campo à vista no começo */}
      <div>
        <label htmlFor="cep" className={ROTULO}>
          CEP
        </label>
        <Controller
          control={form.control}
          name="cep"
          render={({ field }) => {
            const handleCepChange = (
              e: React.ChangeEvent<HTMLInputElement>,
            ) => {
              const { limpo: digitos, formatado } = formatarCep(e.target.value);
              // Sem o maxLength do campo, um 9º dígito não pode derrubar o CEP achado.
              const limpo = digitos.slice(0, 8);
              const cepAnterior = formatarCep(form.getValues("cep")).limpo;
              const ultimoCepCompleto =
                cepAnterior.length === 8
                  ? cepAnterior
                  : cepEmBuscaRef.current || cepAssociadoRef.current;
              field.onChange(formatado);

              // `limpo.length === 8` é portante, não só filtro de busca:
              // um CEP incompleto (7 dígitos) gravaria em `cepEmBuscaRef` um
              // dono que a busca nunca respondeu, e a limpeza de
              // `eraDeOutroCep` dispararia sozinha depois.
              if (limpo.length === 8) {
                if (ultimoCepCompleto !== limpo) {
                  camposEditadosAMaoRef.current.clear();
                  if (ultimoCepCompleto?.length === 8) {
                    form.setValue("number", "", { shouldDirty: true });
                    form.setValue("complement", "", { shouldDirty: true });
                  }
                }
                cepEmBuscaRef.current = limpo;
                setCamposAbertos(false);
                void buscarCep(limpo);
              } else {
                limparResultadoCep();
              }
            };

            return (
              <div className={cn("relative", cepCompacto && "lg:max-w-xs")}>
                <input
                  id="cep"
                  ref={field.ref}
                  name="cep"
                  value={field.value}
                  onChange={handleCepChange}
                  onBlur={field.onBlur}
                  placeholder="00000-000"
                  inputMode="numeric"
                  disabled={loading}
                  readOnly={buscandoCep}
                  aria-invalid={cepComProblema || !!erros.cep}
                  aria-describedby="aviso-cep"
                  className={cn(
                    CAMPO,
                    // 22 px já passa dos 16 px do iPhone; o `md:` repete o 22 px
                    // para o `md:text-[15px]` do CAMPO não encolher o CEP no desktop.
                    "h-16 rounded-[20px] px-4 pr-12 max-[359px]:pr-10 text-[22px] max-[359px]:text-[18px] md:text-[22px] font-bold tracking-[0.04em] tabular-nums placeholder:font-bold placeholder:text-muted-foreground/40 [html[data-theme-mode=glass]_&]:bg-card [html[data-theme-mode=glass]_&]:placeholder:text-muted-foreground",
                    !cepAchado &&
                      !cepComProblema &&
                      !erros.cep &&
                      "[html[data-theme-mode=glass]_&:not(:focus)]:border-muted-foreground",
                    cepAchado &&
                      "border-2 border-emerald-300 bg-background dark:border-emerald-500/50",
                    (cepComProblema || !!erros.cep) && CAMPO_COM_ERRO,
                  )}
                  autoComplete="postal-code"
                />
                <div className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2">
                  {buscandoCep && (
                    <Loader2 className="size-5 animate-spin text-muted-foreground" />
                  )}
                  {!buscandoCep && cepAchado && (
                    <span className="flex size-6 items-center justify-center rounded-full bg-emerald-500 text-white">
                      <Check className="size-3.5" strokeWidth={3} />
                    </span>
                  )}
                  {!buscandoCep && (cepComProblema || !!erros.cep) && (
                    <AlertCircle className="size-5 text-red-600 dark:text-red-400" />
                  )}
                </div>
              </div>
            );
          }}
        />
        {/* Sempre montado: leitor de tela anuncia a mudança de situação. */}
        <div id="aviso-cep" role="status" aria-live="polite">
          {avisoDoCep && (
            <p
              className={cn(
                "ml-0.5 mt-2 flex items-start gap-1.5 text-xs font-medium leading-snug",
                avisoDoCep.tom === "mudo" && "text-muted-foreground",
                avisoDoCep.tom === "erro" && "text-red-600 dark:text-red-400",
                avisoDoCep.tom === "atencao" &&
                  "text-amber-700 dark:text-amber-400",
              )}
            >
              {avisoDoCep.tom !== "mudo" && (
                <AlertCircle className="mt-px size-3.5 shrink-0" />
              )}
              {avisoDoCep.texto}
            </p>
          )}
        </div>
        {(!cepPronto || cepComProblema) && !buscandoCep && <LinkNaoSeiMeuCep />}
      </div>

      {/* Cartão fantasma (antes do CEP) e cartão carregando (durante a busca) */}
      {!cepPronto && !buscandoCep && (
        <div className="flex gap-3 rounded-[18px] border border-dashed border-border bg-muted/30 p-3.5">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-[13px] bg-muted text-muted-foreground/50">
            <MapPin className="size-[18px]" />
          </div>
          <div className="flex-1 pt-0.5">
            <p className="text-[13px] font-semibold text-muted-foreground/70">
              Rua, bairro e cidade aparecem aqui
            </p>
            <div className="mt-2.5 h-3 w-[70%] rounded-md bg-muted" />
            <div className="mt-2 h-3 w-[45%] rounded-md bg-muted" />
          </div>
        </div>
      )}
      {buscandoCep && (
        <div
          className="flex gap-3 rounded-[18px] border border-border bg-muted/30 p-3.5"
          aria-hidden="true"
        >
          <div className="size-10 shrink-0 animate-pulse rounded-[13px] bg-muted" />
          <div className="flex-1 pt-1">
            <div className="h-3.5 w-3/4 animate-pulse rounded-md bg-muted" />
            <div className="mt-2.5 h-3 w-1/2 animate-pulse rounded-md bg-muted" />
            <div className="mt-3 h-[18px] w-[30%] animate-pulse rounded-full bg-muted" />
          </div>
        </div>
      )}

      {mostrarResto && (
        <>
          {/* Endereço achado (ou já salvo): cartão. Senão: os campos. */}
          {mostrarCartao ? (
            <div
              data-testid="cartao-do-endereco"
              className="flex gap-3 rounded-[18px] border border-border bg-muted/30 p-3.5"
            >
              <div className="flex size-10 shrink-0 items-center justify-center rounded-[13px] bg-foreground text-background">
                <MapPin className="size-[18px]" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-semibold tracking-tight text-foreground">
                  {rua}
                </p>
                <p className="mt-0.5 truncate text-[13px] text-muted-foreground">
                  {bairro} · {cidade} – {uf}
                </p>
                <div className="mt-2 flex items-center justify-between gap-2">
                  {resultadoCep?.tipo === "achou" && cepTrouxeRuaEBairro ? (
                    <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-emerald-700 dark:text-emerald-400">
                      <span
                        aria-hidden="true"
                        className="size-1.5 rounded-full bg-emerald-500"
                      />
                      Achado pelo CEP
                    </span>
                  ) : (
                    <span />
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setCamposAbertos(true);
                      requestAnimationFrame(() => form.setFocus("street"));
                    }}
                    disabled={loading}
                    className="-mx-2 -my-3 px-2 py-3 text-[13px] font-semibold text-foreground underline underline-offset-4"
                  >
                    Editar
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div>
              <label htmlFor="street" className={ROTULO}>
                Rua ou avenida
              </label>
              <input
                id="street"
                {...form.register("street", {
                  onChange: () => {
                    camposEditadosAMaoRef.current.add("street");
                    marcarPreenchimentoAMao();
                  },
                })}
                placeholder="Ex: Rua Tiradentes"
                disabled={loading}
                maxLength={TETO_RUA}
                aria-invalid={!!erros.street}
                aria-describedby={erros.street ? "erro-street" : undefined}
                className={cn(CAMPO, erros.street && CAMPO_COM_ERRO)}
                autoComplete="address-line1"
              />
              {erros.street && (
                <MensagemDeErro id="erro-street">
                  {erros.street.message}
                </MensagemDeErro>
              )}
            </div>
          )}

          {/* Número e complemento */}
          <div>
            {/* `minmax(0,1fr)` + `min-w-0`: a coluna do complemento ENCOLHE em vez de
                empurrar a tela para o lado em 320 px; o rótulo quebra ("opcional"
                desce) e `items-end` mantém os dois campos na mesma linha. */}
            <div className="grid grid-cols-[118px_minmax(0,1fr)] items-end gap-2.5">
              <div>
                <label htmlFor="number" className={ROTULO}>
                  Número
                </label>
                <input
                  id="number"
                  {...form.register("number")}
                  // "Ir/Enter" do celular no Número leva ao Complemento em vez
                  // de salvar o endereço antes de ele ser escrito.
                  enterKeyHint="next"
                  onKeyDown={(e) => {
                    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                    e.preventDefault();
                    form.setFocus("complement");
                  }}
                  placeholder="123"
                  disabled={loading}
                  maxLength={TETO_NUMERO}
                  aria-invalid={!!erros.number}
                  aria-describedby={erros.number ? "erro-number" : undefined}
                  className={cn(CAMPO, erros.number && CAMPO_COM_ERRO)}
                  autoComplete="off"
                />
              </div>
              <div className="min-w-0">
                <label
                  htmlFor="complement"
                  className={cn(ROTULO, "flex-wrap gap-y-0")}
                >
                  Complemento
                  <i className={ROTULO_APOIO}>opcional</i>
                </label>
                <input
                  id="complement"
                  {...form.register("complement")}
                  placeholder="Apto, bloco, fundos"
                  disabled={loading}
                  maxLength={TETO_COMPLEMENTO}
                  aria-invalid={!!erros.complement}
                  aria-describedby={
                    erros.complement ? "erro-complement" : undefined
                  }
                  className={cn(CAMPO, erros.complement && CAMPO_COM_ERRO)}
                  autoComplete="address-line2"
                />
              </div>
            </div>
            {erros.number && (
              <MensagemDeErro id="erro-number">
                {erros.number.message}
              </MensagemDeErro>
            )}
            {erros.complement && (
              <MensagemDeErro id="erro-complement">
                {erros.complement.message}
              </MensagemDeErro>
            )}
            <div className="mt-2.5 flex items-center justify-between gap-2">
              <button
                type="button"
                aria-pressed={semNumero}
                disabled={loading}
                onClick={() =>
                  form.setValue("number", semNumero ? "" : SEM_NUMERO, {
                    shouldValidate: true,
                    shouldDirty: true,
                  })
                }
                className={cn(
                  "inline-flex h-11 items-center rounded-xl border border-solid px-3 text-[12px] font-semibold transition-colors",
                  semNumero
                    ? "border-foreground bg-foreground text-background"
                    : "border-border bg-background text-muted-foreground",
                )}
              >
                Sem número
              </button>
              {!referenciaAberta && !referencia && (
                <button
                  type="button"
                  onClick={() => {
                    focarReferenciaAoAbrirRef.current = true;
                    setReferenciaAberta(true);
                  }}
                  disabled={loading}
                  className="inline-flex min-h-11 items-center gap-1.5 text-[13px] font-semibold text-foreground"
                >
                  <Plus className="size-[15px]" />
                  Ponto de referência
                </button>
              )}
            </div>
          </div>

          {(referenciaAberta || !!referencia) && (
            <div>
              <label htmlFor="reference" className={ROTULO}>
                Ponto de referência
                <i className={ROTULO_APOIO}>opcional</i>
              </label>
              <input
                id="reference"
                {...form.register("reference")}
                placeholder="Ex: Próximo ao mercado principal"
                disabled={loading}
                maxLength={TETO_REFERENCIA}
                aria-invalid={!!erros.reference}
                aria-describedby={
                  erros.reference ? "erro-reference" : undefined
                }
                className={cn(CAMPO, erros.reference && CAMPO_COM_ERRO)}
                autoComplete="off"
              />
              {erros.reference && (
                <MensagemDeErro id="erro-reference">
                  {erros.reference.message}
                </MensagemDeErro>
              )}
            </div>
          )}

          {mostrarCampos && (
            <>
              <div>
                <label htmlFor="neighborhood" className={ROTULO}>
                  Bairro
                </label>
                <input
                  id="neighborhood"
                  {...form.register("neighborhood", {
                    onChange: () => {
                      camposEditadosAMaoRef.current.add("neighborhood");
                      marcarPreenchimentoAMao();
                    },
                  })}
                  placeholder="Seu bairro"
                  disabled={loading}
                  maxLength={TETO_NOME}
                  aria-invalid={!!erros.neighborhood}
                  aria-describedby={
                    erros.neighborhood ? "erro-neighborhood" : undefined
                  }
                  className={cn(CAMPO, erros.neighborhood && CAMPO_COM_ERRO)}
                  autoComplete="address-level3"
                />
                {erros.neighborhood && (
                  <MensagemDeErro id="erro-neighborhood">
                    {erros.neighborhood.message}
                  </MensagemDeErro>
                )}
              </div>

              <div className="grid grid-cols-[1fr_84px] gap-2.5">
                <div>
                  <label htmlFor="city" className={ROTULO}>
                    Cidade
                  </label>
                  <input
                    id="city"
                    {...form.register("city", {
                      onChange: () => {
                        camposEditadosAMaoRef.current.add("city");
                        marcarPreenchimentoAMao();
                      },
                    })}
                    placeholder="Cidade"
                    disabled={loading}
                    aria-invalid={!!erros.city}
                    aria-describedby={erros.city ? "erro-city" : undefined}
                    className={cn(CAMPO, erros.city && CAMPO_COM_ERRO)}
                    autoComplete="address-level2"
                  />
                  {erros.city && (
                    <MensagemDeErro id="erro-city">
                      {erros.city.message}
                    </MensagemDeErro>
                  )}
                </div>
                <div>
                  <label htmlFor="state" className={ROTULO}>
                    UF
                  </label>
                  <input
                    id="state"
                    {...campoUf}
                    onBlur={(e) => {
                      form.setValue(
                        "state",
                        normalizarUf(e.currentTarget.value),
                        { shouldDirty: true, shouldValidate: true },
                      );
                      setEditandoUf(false);
                      return campoUf.onBlur(e);
                    }}
                    onPaste={(e) => {
                      const sigla = siglaDaUfColada(
                        e.currentTarget,
                        e.clipboardData.getData("text"),
                      );
                      if (!sigla) return;
                      e.preventDefault();
                      camposEditadosAMaoRef.current.add("state");
                      marcarPreenchimentoAMao();
                      form.setValue("state", sigla, {
                        shouldDirty: true,
                        shouldValidate: true,
                      });
                    }}
                    placeholder="UF"
                    disabled={loading}
                    aria-invalid={!!erros.state}
                    aria-describedby={erros.state ? "erro-state" : undefined}
                    className={cn(
                      CAMPO,
                      "px-2 text-center uppercase",
                      erros.state && CAMPO_COM_ERRO,
                    )}
                    autoComplete="address-level1"
                  />
                  {erros.state && (
                    <MensagemDeErro id="erro-state">
                      {erros.state.message}
                    </MensagemDeErro>
                  )}
                </div>
              </div>
            </>
          )}

          {/* Quem vai receber — já com o nome da conta */}
          <div>
            <label htmlFor="recipient_name" className={ROTULO}>
              Quem vai receber
              {nomeVemDaConta && (
                <span className="text-[11px] font-medium text-muted-foreground">
                  da sua conta
                </span>
              )}
            </label>
            <input
              id="recipient_name"
              {...form.register("recipient_name", {
                onChange: () => {
                  destinatarioEditadoRef.current = true;
                },
              })}
              placeholder="Quem irá receber?"
              disabled={loading}
              maxLength={TETO_NOME}
              aria-invalid={!!erros.recipient_name}
              aria-describedby={
                erros.recipient_name ? "erro-recipient_name" : undefined
              }
              className={cn(CAMPO, erros.recipient_name && CAMPO_COM_ERRO)}
              autoComplete="name"
            />
            {erros.recipient_name && (
              <MensagemDeErro id="erro-recipient_name">
                {erros.recipient_name.message}
              </MensagemDeErro>
            )}
          </div>

          {/* Salvar como — botões; "Outro" abre o campo de texto */}
          <div>
            <p id="rotulo-apelido" className={ROTULO}>
              Salvar como
            </p>
            <div
              role="group"
              aria-labelledby="rotulo-apelido"
              className="flex flex-wrap gap-2"
            >
              {(["Casa", "Trabalho", "Outro"] as const).map((escolha) => {
                const ligado = escolhaApelido === escolha;
                return (
                  <button
                    key={escolha}
                    type="button"
                    aria-pressed={ligado}
                    disabled={loading}
                    onClick={() => {
                      if (escolha === "Outro") {
                        setApelidoOutro(true);
                        // Não deixa "Casa"/"Trabalho" pré-preencher o campo
                        // de texto de quem escolheu escrever o próprio nome.
                        if (escolhaApelido !== "Outro") {
                          form.setValue("name", "", { shouldDirty: true });
                        }
                        requestAnimationFrame(() => form.setFocus("name"));
                        return;
                      }
                      setApelidoOutro(false);
                      form.setValue(
                        "name",
                        escolha === "Casa" ? APELIDO_CASA : APELIDO_TRABALHO,
                        { shouldValidate: true, shouldDirty: true },
                      );
                    }}
                    className={cn(
                      "inline-flex h-11 items-center justify-center rounded-xl border border-solid px-5 text-sm font-semibold transition-colors",
                      ligado
                        ? "border-foreground bg-foreground text-background"
                        : "border-border bg-background text-foreground/80",
                    )}
                  >
                    {escolha}
                  </button>
                );
              })}
            </div>
            {escolhaApelido === "Outro" && (
              <div className="mt-2.5">
                <label htmlFor="name" className="sr-only">
                  Nome deste endereço
                </label>
                <input
                  id="name"
                  {...form.register("name")}
                  placeholder="Ex: Casa da vó, Escritório"
                  disabled={loading}
                  maxLength={TETO_NOME}
                  aria-invalid={!!erros.name}
                  aria-describedby={erros.name ? "erro-name" : undefined}
                  className={cn(CAMPO, erros.name && CAMPO_COM_ERRO)}
                  autoComplete="off"
                />
              </div>
            )}
            {erros.name && (
              <MensagemDeErro id="erro-name">
                {erros.name.message}
              </MensagemDeErro>
            )}
          </div>

          {/* Endereço principal */}
          <div className="flex items-center justify-between gap-3 pt-1">
            <label
              htmlFor="is_default"
              className="min-w-0 flex-1 cursor-pointer"
            >
              <span className="block text-[15px] font-semibold text-foreground">
                Endereço principal
              </span>
              <span className="mt-0.5 block text-xs text-muted-foreground">
                Já vem escolhido no carrinho
              </span>
            </label>
            <Controller
              control={form.control}
              name="is_default"
              render={({ field }) => (
                <Switch
                  id="is_default"
                  name="is_default"
                  checked={field.value}
                  onCheckedChange={field.onChange}
                  disabled={loading}
                  // Ligado em tinta (não na cor da loja), como os chips.
                  className="data-[state=checked]:bg-foreground"
                />
              )}
            />
          </div>

          <div className="flex justify-center">
            <Button
              type="button"
              variant="ghost"
              onClick={onCancel}
              disabled={loading}
              className="h-11 rounded-xl px-5 text-[13px] font-semibold text-muted-foreground"
            >
              Cancelar
            </Button>
          </div>
        </>
      )}

      {/* Barra de salvar: fixa embaixo, acima da navegação inferior */}
      <div className="bottom-docked-navigation sticky z-20 -mx-1 mt-auto border-t border-border bg-background/95 px-1 pb-2.5 pt-3 backdrop-blur md:bottom-[104px] lg:bottom-0">
        <Button
          type="submit"
          disabled={loading || buscandoCep}
          aria-busy={loading}
          className={cn(
            "h-[52px] w-full rounded-2xl bg-foreground text-[15px] font-semibold text-background transition-all hover:bg-foreground/90 active:scale-[0.98]",
            // Antes de haver um CEP completo o botão se mostra apagado, mas
            // continua tocável: tocar nele mostra o que falta (CEP inválido)
            // em vez de não responder.
            !cepPronto && "bg-muted text-muted-foreground hover:bg-muted",
          )}
        >
          {loading ? (
            <>
              <Loader2 className="size-5 animate-spin" aria-hidden="true" />
              <span className="sr-only">Salvando endereço…</span>
            </>
          ) : (
            "Salvar endereço"
          )}
        </Button>
        {/* Só na edição: o pedido guarda a CÓPIA do endereço da compra (de
            propósito), e quem corrige o endereço depois de pagar acha que a
            correção vale para o pedido já feito. Pedido aberto ANTIGO (sem a
            cópia) passa a usar o endereço novo; por isso a frase manda falar
            com a loja em vez de prometer que o pedido não muda. */}
        {initialData && (
          <p className="mt-2 text-center text-[11.5px] font-medium text-muted-foreground">
            Pedidos que você já fez guardam o endereço da compra. Para mudar a
            entrega de um pedido em andamento, fale com a loja.
          </p>
        )}
        <p className="mt-2 flex items-center justify-center gap-1.5 text-[11.5px] font-medium text-muted-foreground">
          <Lock className="size-3" />
          Usado só para a entrega do seu pedido.
        </p>
      </div>
    </form>
  );
}
