import {
  type CupomDisponivel,
  lerCuponsDoCheckout,
} from "@/lib/cupons-do-checkout";
import {
  PRAZO_DA_CONSULTA_DO_CHECKOUT_MS,
  aguardarComPrazo,
  ehConsultaSemResposta,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { supabase } from "@/lib/supabase";
import { arredondarParaCentavos } from "@/lib/utils";
import { useCallback, useEffect, useRef, useState } from "react";

/**
 * A lista de cupons que o checkout mostra (RPC `cupons_do_checkout`,
 * migration 20261187000000). O servidor filtra QUEM vê o quê — este hook só
 * busca, descarta resposta atrasada e diz em que pé está.
 *
 * - `indisponivel`: a loja desligou os cupons, ou o banco ainda não tem a RPC
 *   (front novo publicado antes da migration — PGRST202). A seção cai no
 *   campo de digitar de sempre, sem aviso nenhum.
 * - `erro`: a consulta falhou (rede). A seção oferece "Tentar de novo"; o
 *   campo de digitar continua funcionando.
 * - Mudou o subtotal: busca de novo depois de uma pausa curta (quem mexe na
 *   quantidade não dispara uma consulta por toque), MANTENDO a lista de antes
 *   na tela até a nova chegar.
 * - Mudou a conta (entrou/saiu): busca na hora — o exclusivo de uma conta
 *   nunca fica na tela da outra (a lista velha é apagada antes).
 */
export type SituacaoDosCupons =
  | "carregando"
  | "pronto"
  | "erro"
  | "indisponivel";

interface Parametros {
  readonly subtotal: number;
  readonly userId: string | null;
  readonly ligado: boolean;
}

const PAUSA_DO_SUBTOTAL_MS = 400;
const INTERVALO_VOLTA_A_ABA_MS = 20_000;

/** Cliente sem Supabase (build sem banco, dublês de teste): nem tenta. */
function semCliente(): boolean {
  return typeof (supabase as { rpc?: unknown } | undefined)?.rpc !== "function";
}

/** Função inexistente no banco (PostgREST) ou rota 404: banco antigo. */
function ehRpcAusente(erro: { code?: string; status?: number } | null) {
  return erro?.code === "PGRST202" || erro?.status === 404;
}

export function useCuponsDoCheckout({ subtotal, userId, ligado }: Parametros) {
  const [cupons, setCupons] = useState<CupomDisponivel[]>([]);
  const [situacao, setSituacao] = useState<SituacaoDosCupons>(
    ligado && !semCliente() ? "carregando" : "indisponivel",
  );
  const rodadaRef = useRef(0);
  const contaRef = useRef<string | null>(userId);
  const ausenteRef = useRef(semCliente());
  const subtotalRef = useRef(subtotal);
  const situacaoRef = useRef<SituacaoDosCupons>(situacao);
  const ultimaBuscaRef = useRef(0);
  useEffect(() => {
    subtotalRef.current = subtotal;
  }, [subtotal]);
  useEffect(() => {
    situacaoRef.current = situacao;
  }, [situacao]);

  const buscar = useCallback(
    async (valor: number, opcoes?: { readonly silenciosa?: boolean }) => {
      const rodada = ++rodadaRef.current;
      ultimaBuscaRef.current = Date.now();
      try {
        // Prazo: rede pendurada não pode deixar o esqueleto girando sem botão.
        // Estourar cai no `catch` e vira "erro" (com "Tentar de novo").
        const { data, error } = await aguardarComPrazo(
          // `rpc` devolve um construtor "thenable", não uma Promise.
          Promise.resolve(
            supabase.rpc("cupons_do_checkout", {
              p_subtotal: arredondarParaCentavos(
                Math.max(Number.isFinite(valor) ? valor : 0, 0),
              ),
            }),
          ),
          PRAZO_DA_CONSULTA_DO_CHECKOUT_MS,
          erroDeConsultaSemResposta,
        );
        if (rodada !== rodadaRef.current) return;
        if (error) {
          if (ehRpcAusente(error as { code?: string; status?: number })) {
            ausenteRef.current = true;
            setCupons((antes) => (antes.length === 0 ? antes : []));
            setSituacao("indisponivel");
            return;
          }
          // Releitura silenciosa (volta à aba) com o mesmo subtotal não apaga
          // a lista já válida na tela por uma piscada passageira de rede.
          if (opcoes?.silenciosa && situacaoRef.current === "pronto") {
            return;
          }
          // A lista de antes era de OUTRO subtotal ("faltam R$ X" velho): sai
          // da tela e fica o "Tentar de novo" (revisão, M3).
          setCupons((antes) => (antes.length === 0 ? antes : []));
          setSituacao("erro");
          return;
        }
        setCupons(lerCuponsDoCheckout(data));
        setSituacao("pronto");
      } catch (erro) {
        if (rodada !== rodadaRef.current) return;
        if (
          opcoes?.silenciosa &&
          ehConsultaSemResposta(erro) &&
          situacaoRef.current === "pronto"
        ) {
          return;
        }
        setCupons((antes) => (antes.length === 0 ? antes : []));
        // Sem resposta no prazo é falha de REDE: a seção oferece "Tentar de novo".
        if (ehConsultaSemResposta(erro)) {
          setSituacao("erro");
          return;
        }
        // Lançar (em vez de devolver `error`) é defeito de programação ou
        // cliente sem Supabase (testes) — a seção fica só com o campo.
        setSituacao("indisponivel");
      }
    },
    [],
  );

  // Conta nova: a lista da conta anterior some NA HORA.
  useEffect(() => {
    if (contaRef.current === userId) return;
    contaRef.current = userId;
    rodadaRef.current++;
    setCupons((antes) => (antes.length === 0 ? antes : []));
    if (ligado && !ausenteRef.current) setSituacao("carregando");
  }, [userId, ligado]);

  useEffect(() => {
    if (!ligado || ausenteRef.current) {
      rodadaRef.current++;
      setCupons((antes) => (antes.length === 0 ? antes : []));
      setSituacao("indisponivel");
      return;
    }
    const espera = setTimeout(() => {
      void buscar(subtotal);
    }, PAUSA_DO_SUBTOTAL_MS);
    return () => clearTimeout(espera);
    // `userId` entra para a conta nova buscar de novo.
  }, [subtotal, userId, ligado, buscar]);

  // Volta à aba ou volta da conexão: atualiza a lista mantendo o que já está
  // na tela até a resposta chegar; se a carga anterior falhou, retenta na hora.
  useEffect(() => {
    if (!ligado || ausenteRef.current) return;
    if (typeof document === "undefined" || typeof window === "undefined") {
      return;
    }
    const aoMudarVisibilidade = () => {
      if (document.visibilityState !== "visible" || ausenteRef.current) return;
      if (
        ultimaBuscaRef.current === 0 ||
        Date.now() - ultimaBuscaRef.current < INTERVALO_VOLTA_A_ABA_MS
      ) {
        return;
      }
      void buscar(subtotalRef.current, {
        silenciosa: situacaoRef.current === "pronto",
      });
    };
    const aoVoltarOnline = () => {
      if (ausenteRef.current) return;
      if (situacaoRef.current === "erro") {
        void buscar(subtotalRef.current);
        return;
      }
      if (
        ultimaBuscaRef.current === 0 ||
        Date.now() - ultimaBuscaRef.current < INTERVALO_VOLTA_A_ABA_MS
      ) {
        return;
      }
      void buscar(subtotalRef.current, {
        silenciosa: situacaoRef.current === "pronto",
      });
    };
    document.addEventListener("visibilitychange", aoMudarVisibilidade);
    window.addEventListener("online", aoVoltarOnline);
    return () => {
      document.removeEventListener("visibilitychange", aoMudarVisibilidade);
      window.removeEventListener("online", aoVoltarOnline);
    };
  }, [ligado, buscar]);

  const tentarDeNovo = useCallback(() => {
    if (!ligado || ausenteRef.current) return;
    setSituacao("carregando");
    void buscar(subtotalRef.current);
  }, [buscar, ligado]);

  return { cupons, situacao, tentarDeNovo };
}
