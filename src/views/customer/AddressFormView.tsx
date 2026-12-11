import {
  AddressForm,
  type AlteracoesDoEndereco,
  type DadosDoFormularioDeEndereco,
} from "@/components/ui/custom/AddressForm";
import { useStore } from "@/contexts/StoreContext";
import {
  type ConfrontoDaEdicaoDoEndereco,
  useAddresses,
} from "@/hooks/useAddresses";
import { useAuth } from "@/hooks/useAuth";
import { sessionStorageSeguro } from "@/lib/armazenamento-seguro";
import { nomeDaLoja } from "@/lib/nome-da-loja";
import { limparRascunhoDoEndereco } from "@/lib/rascunho-do-endereco";
import { cn } from "@/lib/utils";
import { useIsPresent } from "framer-motion";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import "./perfil-desktop.css";

interface AddressFormViewProps {
  addressId?: string | null;
  onBack: () => void;
  onEnderecoIndisponivel?: (id: string, mensagem: string) => void;
}

const ENDERECO_INDISPONIVEL = "Este endereço não existe mais.";

// Texto guardado na conta (`user_metadata`): só vale string com conteúdo;
// qualquer outra coisa vira "sem valor" e a tela cai no próximo plano.
function textoDaConta(valor: unknown): string {
  return typeof valor === "string" ? valor.trim() : "";
}

export function AddressFormView({
  addressId,
  onBack,
  onEnderecoIndisponivel,
}: AddressFormViewProps) {
  const { config } = useStore();
  const { user, profile } = useAuth();
  const {
    addresses,
    loading: addressesLoading,
    erroAoCarregar,
    fetchAddresses,
    addAddress,
    updateAddress,
  } = useAddresses();
  // A busca já terminou (com ou sem sucesso)? Só então "não achei" é verdade.
  const [buscou, setBuscou] = useState(false);
  const [tentandoDeNovo, setTentandoDeNovo] = useState(false);
  const tentandoDeNovoRef = useRef(false);
  const montadoRef = useRef(true);

  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
    };
  }, []);

  const tentarCarregarDeNovo = async () => {
    if (tentandoDeNovoRef.current || addressesLoading) return;
    tentandoDeNovoRef.current = true;
    setTentandoDeNovo(true);
    try {
      await fetchAddresses();
    } finally {
      tentandoDeNovoRef.current = false;
      if (montadoRef.current) setTentandoDeNovo(false);
    }
  };

  useEffect(() => {
    let vivo = true;
    Promise.resolve(fetchAddresses()).finally(() => vivo && setBuscou(true));
    return () => {
      vivo = false;
    };
  }, [fetchAddresses]);

  const editingAddress = addressId
    ? addresses.find((a) => a.id === addressId)
    : undefined;

  // "Quem vai receber" já nasce com o nome da conta. O cadastro grava o nome em
  // `user_metadata.full_name` (não `name`): é de lá que ele vem quando o perfil
  // ainda não chegou (mesma ordem do Perfil: perfil, cadastro, `name`).
  const nomeDaConta =
    profile?.full_name ||
    textoDaConta(user?.user_metadata?.full_name) ||
    textoDaConta(user?.user_metadata?.name);

  // A saída animada mantém esta tela montada, mas o histórico já é de outra.
  // Cada presença ativa ganha uma permissão própria: sair a invalida já no
  // commit, mesmo se a saída for interrompida e a mesma instância voltar.
  const presente = useIsPresent();
  const permissaoDeVoltarRef = useRef<symbol | null>(null);
  useLayoutEffect(() => {
    permissaoDeVoltarRef.current = presente ? Symbol() : null;
    return () => {
      permissaoDeVoltarRef.current = null;
    };
  }, [presente]);

  useEffect(() => {
    if (presente && addressId && buscou && !editingAddress && !erroAoCarregar) {
      onEnderecoIndisponivel?.(addressId, ENDERECO_INDISPONIVEL);
    }
  }, [
    addressId,
    buscou,
    editingAddress,
    erroAoCarregar,
    onEnderecoIndisponivel,
    presente,
  ]);

  const handleSubmit = async (
    data: DadosDoFormularioDeEndereco,
    alteracoes?: AlteracoesDoEndereco,
    confronto?: ConfrontoDaEdicaoDoEndereco,
  ): Promise<boolean> => {
    const permissao = permissaoDeVoltarRef.current;
    const contaNoEnvio = user?.id ?? null;
    const alvoNoEnvio = addressId ?? null;
    let success = false;
    if (addressId) {
      if (!confronto) return false;
      // Só o que a cliente mudou: a tela pode estar velha, e reenviar o resto
      // desfaria a correção feita em outro aparelho.
      success = await updateAddress(addressId, alteracoes ?? data, confronto);
    } else {
      // Endereço novo: o formulário sempre manda `is_default`.
      const newAddr = await addAddress({
        ...data,
        is_default: data.is_default ?? false,
      });
      success = !!newAddr;
    }

    if (success) {
      limparRascunhoDoEndereco(
        sessionStorageSeguro(),
        contaNoEnvio,
        alvoNoEnvio,
      );
    }

    if (
      success &&
      permissao !== null &&
      permissaoDeVoltarRef.current === permissao
    ) {
      onBack();
    }
    return success;
  };

  // Editar um endereço que não está na lista (apagado em outro aparelho ou
  // link antigo) não abre formulário em branco com título "Editar endereço".
  if (addressId && !editingAddress) {
    const recarregando = tentandoDeNovo || Boolean(addressesLoading);
    return (
      <div
        data-perfil-desktop="endereco"
        data-perfil-peca="estado"
        className="pb-customer flex min-h-full flex-col items-center justify-center gap-4 bg-background p-6 text-center"
      >
        <p className="text-sm text-muted-foreground">
          {!buscou
            ? "Carregando…"
            : erroAoCarregar
              ? "Não conseguimos carregar este endereço."
              : ENDERECO_INDISPONIVEL}
        </p>
        {buscou && (
          <div className="flex flex-wrap items-center justify-center gap-3">
            {erroAoCarregar && (
              <button
                type="button"
                disabled={recarregando}
                aria-busy={recarregando}
                onClick={() => {
                  void tentarCarregarDeNovo();
                }}
                className="min-h-11 rounded-full bg-foreground px-6 py-3 text-xs font-bold uppercase tracking-wider text-background disabled:opacity-60"
              >
                {recarregando ? "Tentando…" : "Tentar de novo"}
              </button>
            )}
            <button
              type="button"
              onClick={onBack}
              className="min-h-11 rounded-full border border-solid border-border px-6 py-3 text-xs font-bold uppercase tracking-wider text-foreground"
            >
              Voltar
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      data-perfil-desktop="endereco"
      className="pb-customer flex min-h-full flex-col bg-background"
    >
      <div
        data-perfil-peca="formulario"
        className="mx-auto flex w-full max-w-md flex-1 flex-col px-5 pt-5 lg:max-w-2xl lg:pb-8"
      >
        <AddressForm
          initialData={editingAddress}
          usuarioId={user?.id ?? null}
          enderecoId={addressId ?? null}
          onSubmit={handleSubmit}
          onCancel={onBack}
          nomeDaConta={nomeDaConta}
          cepCompacto
          cabecalho={(passos) => (
            <div data-perfil-peca="titulo" className="mb-1">
              {/* Barra de 3 passos (redesenho "Tinta"): decorativa, o texto
                  "N de 3" já informa. Em tinta o que está feito, em linha
                  fina o que falta. */}
              <div
                data-testid="barra-de-passos"
                aria-hidden="true"
                className="mb-5 flex gap-1.5"
              >
                {passos.segmentos.map((segmento) => (
                  <span
                    key={segmento.id}
                    data-cheio={segmento.cheio}
                    className={cn(
                      "h-[3px] flex-1 rounded-full",
                      segmento.cheio ? "bg-foreground" : "bg-border",
                    )}
                  />
                ))}
              </div>
              {/* O nome da tela, como na prévia aprovada ("Novo endereço"): o
                  app não tem título de tela no cabeçalho, e a jornada
                  trocar-endereco-carrinho (e2e) procura este texto — por isso
                  ele fica num elemento só dele, e o "· N de 3" noutro. */}
              {!addressId && (
                <p
                  data-testid="rotulo-do-passo"
                  className="mb-2 font-mono text-[11px] uppercase tracking-[0.12em] text-muted-foreground"
                >
                  <span>Novo endereço</span>
                  <span> · {passos.atual} de 3</span>
                </p>
              )}
              <h2 className="text-[28px] font-bold leading-8 tracking-tight text-foreground">
                {addressId ? "Editar endereço" : "Para onde vamos entregar?"}
              </h2>
              <p className="mt-2 text-[15px] leading-snug text-muted-foreground">
                {addressId
                  ? "Atualize os dados para entrega."
                  : `Seu pedido da ${nomeDaLoja(config)}: comece pelo CEP e a gente completa o resto.`}
              </p>
            </div>
          )}
        />
      </div>
    </div>
  );
}
