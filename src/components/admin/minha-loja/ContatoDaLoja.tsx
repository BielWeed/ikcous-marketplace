import {
  RascunhosBufferizados,
  useRascunhosBufferizados,
} from "@/components/admin/rascunhos-bufferizados";
import { AcaoDaBarra } from "@/components/layouts/AcaoDaBarra";
import { useStore } from "@/contexts/StoreContext";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { mensagemDeErroDoPainel } from "@/lib/erro-do-painel";
import { normalizarFraseDeCompartilhar } from "@/lib/mensagem-de-compartilhar";
import type { EditorDeMinhaLoja } from "@/views/admin/AdminAboutStoreView";
import { RefreshCw, Save } from "lucide-react";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import { MensagemDeCompartilhar } from "./MensagemDeCompartilhar";
import { WhatsAppDaLoja } from "./WhatsAppDaLoja";
import { numeroComPais, numeroParaOCampo, whatsappParaGravar } from "./contato";

// Bloco "Contato" de Minha loja (painel simples, D9): o WhatsApp da loja e a
// mensagem de compartilhar, que antes moravam na tela "Atendimento". Tem
// Coordenado por Minha loja: grava SÓ `whatsappNumber` e
// `shareText`. O horário NUNCA entra neste pacote — regravar o que a tela
// carregou na abertura apagava o que a lojista salvou depois (A1, 09/10/2026);
// o editor único do horário é o BusinessHoursSection. O endereço e a
// descrição continuam em uma gravação separada do contato.

interface ContatoDaLojaProps {
  readonly onRegistrarSalvamento?: (editor: EditorDeMinhaLoja) => void;
  /** Só a tela ativa ocupa a prateleira da navegação. */
  readonly ativa?: boolean;
  /** Avisa a tela quando há alteração não salva (guarda de navegação). */
  readonly onDirtyChange?: (pendente: boolean) => void;
  /** Voltar do aparelho com a folha de modelos aberta: fecha só a folha. */
  readonly onSetBackOverride?: (fn: (() => void) | null) => void;
}

export const ContatoDaLoja = memo(function ContatoDaLoja({
  ativa = true,
  onRegistrarSalvamento,
  onDirtyChange,
  onSetBackOverride,
}: ContatoDaLojaProps) {
  const { config, isLoaded, updateConfig } = useStore();
  const offline = useOnlineStatus();

  // O que está salvo (a "base") e o que a lojista tem na tela.
  const baseWhatsapp = numeroParaOCampo(config.whatsappNumber);
  const baseTexto = config.shareText || "";
  const [whatsapp, setWhatsapp] = useState(baseWhatsapp);
  const [texto, setTexto] = useState(baseTexto);
  const [carga, setCarga] = useState({ texto: baseTexto, id: 0 });
  const [salvando, setSalvando] = useState(false);
  const {
    registro: informarRascunho,
    temRascunhoPendente,
    descarregarRascunhos,
  } = useRascunhosBufferizados({ propagarAoPai: true });
  const whatsappRef = useRef(baseWhatsapp);
  const atualizarWhatsapp = useCallback((valor: string) => {
    whatsappRef.current = valor;
    setWhatsapp(valor);
  }, []);
  const fraseParaGravar = normalizarFraseDeCompartilhar(texto);

  // Config que chega depois (carga assíncrona, salvamento): o campo adota o
  // valor novo SÓ se a lojista não mexeu nele desde a base anterior — o que
  // ela digitou nunca é sobrescrito.
  const baseAnterior = useRef({ whatsapp: baseWhatsapp, texto: baseTexto });
  useEffect(() => {
    const anterior = baseAnterior.current;
    if (anterior.whatsapp === baseWhatsapp && anterior.texto === baseTexto) {
      return;
    }
    baseAnterior.current = { whatsapp: baseWhatsapp, texto: baseTexto };
    if (numeroComPais(whatsapp) === numeroComPais(anterior.whatsapp)) {
      whatsappRef.current = baseWhatsapp;
      setWhatsapp(baseWhatsapp);
    }
    if (
      texto === anterior.texto ||
      fraseParaGravar === anterior.texto ||
      fraseParaGravar === baseTexto
    ) {
      setTexto(baseTexto);
      setCarga((atual) => ({ texto: baseTexto, id: atual.id + 1 }));
    }
  }, [baseWhatsapp, baseTexto, whatsapp, texto, fraseParaGravar]);

  const fraseMudou = texto !== baseTexto && fraseParaGravar !== baseTexto;
  const alterado =
    numeroComPais(whatsapp) !== numeroComPais(baseWhatsapp) || fraseMudou;

  // O sinal que liga a guarda do App: com alteração não salva (ou salvando) o
  // App sabe que há trabalho em aberto antes de a lojista sair da tela. Nada
  // aqui desmonta ao navegar — este sinal é a guarda.
  const onDirtyChangeRef = useRef(onDirtyChange);
  useLayoutEffect(() => {
    onDirtyChangeRef.current = onDirtyChange;
  });
  const pendente = alterado || temRascunhoPendente || salvando;
  useEffect(() => {
    onDirtyChangeRef.current?.(pendente);
  }, [pendente]);
  useEffect(() => () => onDirtyChangeRef.current?.(false), []);

  useLayoutEffect(() => {
    onRegistrarSalvamento?.({
      alterado: alterado || temRascunhoPendente,
      salvar,
    });
  });

  async function salvar(): Promise<boolean> {
    if (offline) {
      toast.error("Sem conexão com a internet", {
        description: "Você precisa estar online para salvar o contato.",
      });
      return false;
    }
    if (salvando) return false;
    descarregarRascunhos();
    const whatsappAtual = whatsappRef.current;

    // O número só vai (e só é validado) se a lojista o mexeu: reenviar o da
    // tela, que pode estar velho (ela o trocou em outro aparelho), desfaria a
    // troca e a loja voltaria a receber pedidos no número antigo. Sem nada
    // mudado, segue como antes (manda o número).
    const numeroMudou =
      numeroComPais(whatsappAtual) !== numeroComPais(baseWhatsapp);
    const mandarNumero = numeroMudou || texto === baseTexto;

    // Vazio grava NULL (decisão do Gabriel, 30/08: WhatsApp é configuração DA
    // lojista); preenchido, 10-11 dígitos (DDD + número) ganham o 55.
    const paraGravar = mandarNumero
      ? whatsappParaGravar(whatsappAtual, true)
      : null;
    if (paraGravar && !paraGravar.valido) {
      toast.error("WhatsApp inválido");
      return false;
    }

    setSalvando(true);
    try {
      // O toast de erro sai de dentro do `updateConfig`; aqui só não se segue
      // em frente. Sem isto, o admin via "salvo" sobre uma gravação que
      // falhou — e o WhatsApp é o único canal de fechamento de pedido da loja
      // (ADMIN-010, #94).
      // `silentSuccess` cala só o "Configurações salvas" genérico: sai um
      // único aviso, o "Contato salvo" daqui (o de erro continua do contexto).
      const salvou = await updateConfig(
        {
          ...(paraGravar?.valido ? { whatsappNumber: paraGravar.valor } : {}),
          // Só manda a frase se ela mudou: reenviar a de sempre "congelava" o
          // nome da loja nela (a leitura só acompanha o nome enquanto o texto
          // for o padrão).
          ...(fraseMudou ? { shareText: fraseParaGravar } : {}),
        },
        { silentSuccess: true },
      );
      if (!salvou) return false;
      toast.success("Contato salvo");
      return true;
    } catch (erro) {
      toast.error(mensagemDeErroDoPainel(erro, "salvar"));
      return false;
    } finally {
      setSalvando(false);
    }
  }

  return (
    <RascunhosBufferizados.Provider value={informarRascunho}>
      <div className="space-y-6">
        <WhatsAppDaLoja
          valor={whatsapp}
          onMudar={atualizarWhatsapp}
          desabilitado={offline}
        />

        <div
          data-minha-loja-contato-mensagem=""
          className="border-t border-admin-border pt-6"
        >
          <MensagemDeCompartilhar
            texto={texto}
            carga={carga}
            onMudar={setTexto}
            desabilitado={offline}
            onSetBackOverride={onSetBackOverride}
          />
        </div>

        {!onRegistrarSalvamento && (
          <AcaoDaBarra ativa={ativa} aria-label="Ações do contato da loja">
            <button
              type="button"
              onClick={() => void salvar()}
              disabled={
                !isLoaded ||
                offline ||
                salvando ||
                !(alterado || temRascunhoPendente)
              }
              title="Salva o WhatsApp e a mensagem de compartilhamento"
              className="admin-barra-principal flex min-h-14 w-full items-center justify-center gap-2 rounded-xl bg-foreground px-5 text-xs font-black uppercase tracking-[0.12em] text-background transition-all hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-admin-bg active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 disabled:grayscale"
            >
              {salvando ? (
                <>
                  <RefreshCw
                    aria-hidden="true"
                    className="size-4 animate-spin"
                  />
                  <span>Salvando...</span>
                </>
              ) : (
                <>
                  <Save aria-hidden="true" className="size-4" />
                  <span>Salvar contato</span>
                </>
              )}
            </button>
          </AcaoDaBarra>
        )}
      </div>
    </RascunhosBufferizados.Provider>
  );
});
