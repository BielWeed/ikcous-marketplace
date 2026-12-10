// O RASCUNHO DO FORMULÁRIO DE ENDEREÇO — voltar ou cancelar não apaga o que a
// cliente digitou.
//
// POR QUE sessionStorage: é da ABA. Sobrevive ao sair e voltar da tela de
// endereço (carrinho/perfil ou modal do checkout) e ao recarregar a aba, e
// morre ao fechar a aba ou ao sair da conta (AuthContext chama
// `limparTodosOsRascunhosDoEndereco()`).
//
// ISOLAMENTO: a chave separa conta/convidado (`u:<id>` vs `convidado`) e
// endereço (`e:<id>` vs `novo`), e o valor guardado repete `conta` e
// `enderecoId` — a leitura confere os dois e ignora qualquer rascunho de outra
// conta ou de outro endereço. Vale por VALIDADE_MS (2 h); vencido ou ilegível,
// a leitura apaga.
//
// Tudo aqui é melhor esforço: armazenamento indisponível ou cheio nunca quebra
// a tela.

import type { ArmazenamentoSimples } from "./chave-do-pedido";
import { PREFIXO_DO_RASCUNHO_DO_ENDERECO as PREFIXO } from "./limpar-rascunhos-do-endereco";

const VALIDADE_MS = 2 * 60 * 60 * 1000;
const TETO_TEXTO = 1000;
const TETO_CEP = 20;
const TETO_NUMERO = 50;
const TETO_UF = 40;

export type CampoEditadoAMaoDoEndereco =
  | "street"
  | "neighborhood"
  | "city"
  | "state";

const CAMPOS_EDITADOS_A_MAO: readonly CampoEditadoAMaoDoEndereco[] = [
  "street",
  "neighborhood",
  "city",
  "state",
];

export interface BaseDoRascunhoDoEndereco {
  name: string;
  cep: string;
  street: string;
  number: string;
  complement: string;
  neighborhood: string;
  city: string;
  state: string;
  reference: string;
  recipient_name: string;
  is_default: boolean;
}

export interface RascunhoDoEndereco extends BaseDoRascunhoDoEndereco {
  destinatarioEditado: boolean;
  apelidoOutro: boolean;
  camposAbertos: boolean;
  referenciaAberta: boolean;
  cepAssociado: string | null;
  camposEditadosAMao: CampoEditadoAMaoDoEndereco[];
  /**
   * Versão do endereço de onde a edição partiu (`valoresDoEndereco`). Ausente
   * em cadastro novo; em edição, sem ela o formulário descarta o rascunho.
   */
  base?: BaseDoRascunhoDoEndereco | null;
}

interface Guardado extends RascunhoDoEndereco {
  conta: string | null;
  enderecoId: string | null;
  salvoEm: number;
}

function normalizarParte(valor: string | null | undefined): string | null {
  if (typeof valor !== "string") return null;
  const limpo = valor.trim();
  return limpo.length > 0 ? limpo : null;
}

function chaveDe(conta: string | null, enderecoId: string | null): string {
  const parteConta = conta ? `u:${conta}` : "convidado";
  const parteAlvo = enderecoId ? `e:${enderecoId}` : "novo";
  return `${PREFIXO}${parteConta}:${parteAlvo}`;
}

function textoSeguro(valor: unknown, teto: number): string {
  return typeof valor === "string" ? valor.slice(0, teto) : "";
}

function lerCepAssociado(valor: unknown): string | null {
  if (typeof valor !== "string") return null;
  const digitos = valor.replace(/\D/g, "");
  return digitos.length === 8 ? digitos : null;
}

function lerCamposEditadosAMao(valor: unknown): CampoEditadoAMaoDoEndereco[] {
  if (!Array.isArray(valor)) return [];
  const vistos = new Set<CampoEditadoAMaoDoEndereco>();
  for (const item of valor) {
    if (
      typeof item === "string" &&
      (CAMPOS_EDITADOS_A_MAO as readonly string[]).includes(item)
    ) {
      vistos.add(item as CampoEditadoAMaoDoEndereco);
    }
  }
  return Array.from(vistos);
}

function lerBaseDoRascunho(valor: unknown): BaseDoRascunhoDoEndereco | null {
  if (typeof valor !== "object" || valor === null || Array.isArray(valor)) {
    return null;
  }
  const b = valor as Record<string, unknown>;
  if (
    typeof b.name !== "string" ||
    typeof b.cep !== "string" ||
    typeof b.street !== "string" ||
    typeof b.number !== "string" ||
    typeof b.complement !== "string" ||
    typeof b.neighborhood !== "string" ||
    typeof b.city !== "string" ||
    typeof b.state !== "string" ||
    typeof b.reference !== "string" ||
    typeof b.recipient_name !== "string" ||
    typeof b.is_default !== "boolean"
  ) {
    return null;
  }
  return {
    name: b.name.slice(0, TETO_TEXTO),
    cep: b.cep.slice(0, TETO_CEP),
    street: b.street.slice(0, TETO_TEXTO),
    number: b.number.slice(0, TETO_NUMERO),
    complement: b.complement.slice(0, TETO_TEXTO),
    neighborhood: b.neighborhood.slice(0, TETO_TEXTO),
    city: b.city.slice(0, TETO_TEXTO),
    state: b.state.slice(0, TETO_UF),
    reference: b.reference.slice(0, TETO_TEXTO),
    recipient_name: b.recipient_name.slice(0, TETO_TEXTO),
    is_default: b.is_default,
  };
}

export function salvarRascunhoDoEndereco(
  armazenamento: ArmazenamentoSimples,
  conta: string | null | undefined,
  enderecoId: string | null | undefined,
  rascunho: RascunhoDoEndereco,
): void {
  const contaNorm = normalizarParte(conta);
  const alvoNorm = normalizarParte(enderecoId);
  try {
    const base = lerBaseDoRascunho(rascunho.base);
    const guardado: Guardado = {
      conta: contaNorm,
      enderecoId: alvoNorm,
      salvoEm: Date.now(),
      name: rascunho.name.slice(0, TETO_TEXTO),
      cep: rascunho.cep.slice(0, TETO_CEP),
      street: rascunho.street.slice(0, TETO_TEXTO),
      number: rascunho.number.slice(0, TETO_NUMERO),
      complement: rascunho.complement.slice(0, TETO_TEXTO),
      neighborhood: rascunho.neighborhood.slice(0, TETO_TEXTO),
      city: rascunho.city.slice(0, TETO_TEXTO),
      state: rascunho.state.slice(0, TETO_UF),
      reference: rascunho.reference.slice(0, TETO_TEXTO),
      recipient_name: rascunho.recipient_name.slice(0, TETO_TEXTO),
      is_default: Boolean(rascunho.is_default),
      destinatarioEditado: Boolean(rascunho.destinatarioEditado),
      apelidoOutro: Boolean(rascunho.apelidoOutro),
      camposAbertos: Boolean(rascunho.camposAbertos),
      referenciaAberta: Boolean(rascunho.referenciaAberta),
      cepAssociado: lerCepAssociado(rascunho.cepAssociado),
      camposEditadosAMao: lerCamposEditadosAMao(rascunho.camposEditadosAMao),
      ...(base ? { base } : {}),
    };
    armazenamento.setItem(
      chaveDe(contaNorm, alvoNorm),
      JSON.stringify(guardado),
    );
  } catch {
    // Melhor esforço: armazenamento indisponível ou cheio nunca quebra a tela.
  }
}

/**
 * O rascunho DESTA conta (ou convidado) para ESTE endereço (ou novo), ou `null`.
 * Ilegível ou vencido é apagado; o de outra conta ou outro endereço (mesmo
 * adulterado sob esta chave) é ignorado.
 */
export function lerRascunhoDoEndereco(
  armazenamento: ArmazenamentoSimples,
  conta: string | null | undefined,
  enderecoId: string | null | undefined,
): RascunhoDoEndereco | null {
  const contaNorm = normalizarParte(conta);
  const alvoNorm = normalizarParte(enderecoId);
  const chave = chaveDe(contaNorm, alvoNorm);
  try {
    const cru = armazenamento.getItem(chave);
    if (!cru) return null;
    const v: unknown = JSON.parse(cru);
    if (typeof v !== "object" || v === null || Array.isArray(v)) {
      armazenamento.removeItem(chave);
      return null;
    }
    const d = v as Record<string, unknown>;
    if (d.conta !== contaNorm || d.enderecoId !== alvoNorm) return null;
    const salvoEm = d.salvoEm;
    const idade =
      typeof salvoEm === "number" && Number.isFinite(salvoEm)
        ? Date.now() - salvoEm
        : Number.NaN;
    if (!(idade >= 0 && idade <= VALIDADE_MS)) {
      armazenamento.removeItem(chave);
      return null;
    }
    const base = lerBaseDoRascunho(d.base);
    return {
      name: textoSeguro(d.name, TETO_TEXTO),
      cep: textoSeguro(d.cep, TETO_CEP),
      street: textoSeguro(d.street, TETO_TEXTO),
      number: textoSeguro(d.number, TETO_NUMERO),
      complement: textoSeguro(d.complement, TETO_TEXTO),
      neighborhood: textoSeguro(d.neighborhood, TETO_TEXTO),
      city: textoSeguro(d.city, TETO_TEXTO),
      state: textoSeguro(d.state, TETO_UF),
      reference: textoSeguro(d.reference, TETO_TEXTO),
      recipient_name: textoSeguro(d.recipient_name, TETO_TEXTO),
      is_default: d.is_default === true,
      destinatarioEditado: d.destinatarioEditado === true,
      apelidoOutro: d.apelidoOutro === true,
      camposAbertos: d.camposAbertos === true,
      referenciaAberta: d.referenciaAberta === true,
      cepAssociado: lerCepAssociado(d.cepAssociado),
      camposEditadosAMao: lerCamposEditadosAMao(d.camposEditadosAMao),
      ...(base ? { base } : {}),
    };
  } catch {
    try {
      armazenamento.removeItem(chave);
    } catch {
      // idem acima
    }
    return null;
  }
}

/** Ao salvar com sucesso (ou em conflito que recarrega o banco): o rascunho sai. */
export function limparRascunhoDoEndereco(
  armazenamento: ArmazenamentoSimples,
  conta: string | null | undefined,
  enderecoId: string | null | undefined,
): void {
  const contaNorm = normalizarParte(conta);
  const alvoNorm = normalizarParte(enderecoId);
  try {
    armazenamento.removeItem(chaveDe(contaNorm, alvoNorm));
  } catch {
    // idem acima
  }
}

export { limparTodosOsRascunhosDoEndereco } from "./limpar-rascunhos-do-endereco";
