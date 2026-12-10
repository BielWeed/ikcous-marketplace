import { EstadoComPonto } from "@/components/admin/primitivos/EstadoComPonto";
import { useStore } from "@/contexts/StoreContext";
import { useAuth } from "@/hooks/useAuth";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { usePushNotifications } from "@/hooks/usePushNotifications";
import {
  PASSOS_PARA_INSTALAR_NO_IOS,
  adiamentoEstaValendo,
  adiarOsAvisos,
  ehAparelhoDaApple,
  estaComoAppInstalado,
  lerAdiamentoDosAvisos,
  passosParaLiberarOsAvisos,
  situacaoDosAvisos,
} from "@/lib/avisos-do-aparelho";
import { falhaDePushSemConfirmacao } from "@/lib/motivo-da-falha-de-push";
import { nomeDaLoja } from "@/lib/nome-da-loja";
import {
  PRAZO_DA_EDGE_DE_ENVIO_DE_PUSH_MS,
  aguardarComPrazo,
  ehConsultaSemResposta,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { supabase } from "@/lib/supabase";
import { classeDoTexto } from "@/lib/tons-de-estado";
import { BellOff, BellRing, ChevronRight, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { BOTAO_INICIO } from "./visualDoInicio";

const TILE_DO_AVISO =
  "flex size-10 shrink-0 items-center justify-center rounded-xl border border-admin-border bg-admin-raised";

type EstadoDoTeste =
  | "ocioso"
  | "enviando"
  | "enviado"
  | "falhou"
  | "sem-rede"
  | "sem-confirmacao"
  | "sem-resposta";

const BOTAO_PRIMARIO = BOTAO_INICIO;
const BOTAO_SECUNDARIO = BOTAO_INICIO;

function ListaDePassos({ passos }: Readonly<{ passos: readonly string[] }>) {
  return (
    <ol className="mt-3 list-inside list-decimal space-y-1.5 text-xs leading-relaxed text-zinc-200">
      {passos.map((passo) => (
        <li key={passo}>{passo}</li>
      ))}
    </ol>
  );
}

/**
 * Cartão do Início que avisa quando ESTE aparelho não recebe aviso de pedido
 * novo — sem isso a loja só vê o pedido quando abre o painel — e deixa ligar
 * com um toque. Só existe para o lojista (admin) logado, e some sozinho
 * quando o aparelho está inscrito. Reaparece se a inscrição se perder (a
 * sonda do `usePushNotifications` lê o navegador a cada montagem, e o Sair
 * descadastra o aparelho da conta).
 *
 * O que ele NÃO faz: não pede permissão ao abrir (o navegador só deixa pedir
 * num toque da pessoa), e nunca promete entrega — o teste diz "enviado" só
 * quando o servidor de avisos confirmou que aceitou, e mesmo assim manda
 * conferir no aparelho.
 */
export function CartaoDeAvisosDoAparelho({
  aoFechar,
}: Readonly<{
  /** Chamado quando o cartão se fecha ("Agora não", "Pronto"): a tela leva o
   * foco para um lugar vivo, em vez de o teclado/leitor de tela o perder. */
  aoFechar?: () => void;
}>) {
  // A sonda do hook lê a permissão UMA vez, ao montar. Quem sai para liberar
  // os avisos nas configurações do aparelho e volta encontraria o cartão ainda
  // dizendo "bloqueado": o cartão interno avisa quando o navegador já diz outra
  // coisa, e aqui ele é montado de novo (lê tudo outra vez).
  const [leitura, setLeitura] = useState(0);
  const reler = useCallback(() => setLeitura((n) => n + 1), []);
  return <CartaoInterno key={leitura} aoFechar={aoFechar} aoReler={reler} />;
}

function CartaoInterno({
  aoFechar,
  aoReler,
}: Readonly<{ aoFechar?: () => void; aoReler: () => void }>) {
  const { isAdmin } = useAuth();
  // Quem mantém o religar e a troca de inscrição é a `GuardaDosAvisosDoAparelho`
  // do AdminLayout: uma só instância, para não haver dois ouvintes.
  const {
    isSupported,
    permission,
    subscription,
    semConta,
    sondado,
    subscribe,
    unsubscribe,
  } = usePushNotifications({ cuidaDoCicloDeVida: false });
  const { config } = useStore();
  const isOffline = useOnlineStatus();
  const nomeDoApp = nomeDaLoja(config);

  const [adiadoAte, setAdiadoAte] = useState<number | null>(() =>
    lerAdiamentoDosAvisos(),
  );
  const [ligando, setLigando] = useState(false);
  const [erroDeLigar, setErroDeLigar] = useState<string | null>(null);
  const [religando, setReligando] = useState(false);
  const [erroDeReligar, setErroDeReligar] = useState<string | null>(null);
  // A inscrição que ESTE cartão acabou de criar. Com ela o cartão fica na tela
  // para oferecer o teste, em vez de sumir no mesmo instante em que o hook
  // passa a enxergar o aparelho como inscrito.
  const [inscricaoNova, setInscricaoNova] = useState<PushSubscription | null>(
    null,
  );
  const [encerrado, setEncerrado] = useState(false);
  const [teste, setTeste] = useState<EstadoDoTeste>("ocioso");
  const botaoDeTesteRef = useRef<HTMLButtonElement>(null);
  // Trava de toque duplo: o estado só muda no render seguinte, e dois toques
  // no mesmo instante leem o mesmo `false` — com o hook, o segundo toque
  // pediria a permissão e gravaria a inscrição duas vezes.
  const emVoo = useRef({ ligar: false, teste: false, religar: false });

  // O botão "Ligar" some quando dá certo: sem isto o foco do teclado e do
  // leitor de tela cairia no corpo da página.
  useEffect(() => {
    if (inscricaoNova) botaoDeTesteRef.current?.focus();
  }, [inscricaoNova]);

  // Voltou à tela (ou à janela) e a permissão do navegador já não é a que a
  // sonda leu: refaz a leitura inteira.
  useEffect(() => {
    const conferir = () => {
      if (document.visibilityState === "hidden") return;
      // No meio de "Ligar": o balão de permissão fecha, o foco volta à janela
      // e o navegador já diz "granted" ANTES de o hook atualizar o próprio
      // estado. Reler agora reconstruiria o cartão e jogaria fora o "Avisos
      // ligados / Mandar teste" que está para aparecer (e a trava de toque
      // duplo). Quem está ligando já vai atualizar a permissão sozinho.
      if (emVoo.current.ligar || emVoo.current.religar) return;
      if (typeof Notification === "undefined") return;
      if (Notification.permission !== permission) aoReler();
    };
    document.addEventListener("visibilitychange", conferir);
    window.addEventListener("focus", conferir);
    return () => {
      document.removeEventListener("visibilitychange", conferir);
      window.removeEventListener("focus", conferir);
    };
  }, [permission, aoReler]);

  if (!isAdmin || semConta || encerrado) return null;

  const ligar = async () => {
    if (emVoo.current.ligar) return;
    if (isOffline) {
      setErroDeLigar("Sem internet agora. Conecte-se e toque de novo.");
      return;
    }
    emVoo.current.ligar = true;
    setLigando(true);
    setErroDeLigar(null);
    try {
      const nova = await subscribe();
      if (nova) {
        setInscricaoNova(nova);
      } else {
        setErroDeLigar("Não foi possível ligar os avisos agora.");
      }
    } catch (erro) {
      // O hook também mostra a causa em aviso passageiro (2,5 a 8 s); aqui ela
      // fica FIXA, porque é a instrução de como resolver (ex.: ligar as
      // notificações do app nas configurações do celular). A frase do hook já
      // vem traduzida em `.message`; só ela é repetida — o texto cru de um
      // erro qualquer (DOMException, Postgrest) nunca chega à tela.
      const traduzida =
        erro instanceof Error &&
        erro.name === "PushSubscribeError" &&
        erro.message.trim() !== "";
      setErroDeLigar(
        traduzida
          ? (erro as Error).message
          : "Os avisos não foram ligados. Tente de novo em instantes.",
      );
    } finally {
      emVoo.current.ligar = false;
      setLigando(false);
    }
  };

  const religar = async () => {
    if (emVoo.current.religar || emVoo.current.teste) return;
    if (isOffline) {
      setErroDeReligar("Sem internet agora. Conecte-se e toque de novo.");
      return;
    }
    emVoo.current.religar = true;
    setReligando(true);
    setErroDeReligar(null);
    try {
      if (typeof unsubscribe === "function") {
        const desligou = await unsubscribe();
        if (!desligou) {
          setErroDeReligar(
            "Não foi possível religar os avisos agora. Tente de novo em instantes.",
          );
          return;
        }
      }
      const nova = await subscribe();
      if (nova) {
        setInscricaoNova(nova);
        setTeste("ocioso");
      } else {
        setInscricaoNova(null);
        setTeste("ocioso");
        setErroDeLigar("Não foi possível ligar os avisos agora.");
      }
    } catch (erro) {
      const traduzida =
        erro instanceof Error &&
        erro.name === "PushSubscribeError" &&
        erro.message.trim() !== "";
      setInscricaoNova(null);
      setTeste("ocioso");
      setErroDeLigar(
        traduzida
          ? (erro as Error).message
          : "Os avisos não foram ligados. Tente de novo em instantes.",
      );
    } finally {
      emVoo.current.religar = false;
      setReligando(false);
    }
  };

  const mandarTeste = async () => {
    const alvo = inscricaoNova ?? subscription;
    if (!alvo || emVoo.current.teste || emVoo.current.religar) return;
    if (isOffline) {
      setErroDeReligar(null);
      setTeste("sem-rede");
      return;
    }
    emVoo.current.teste = true;
    setErroDeReligar(null);
    setTeste("enviando");
    try {
      const { endpoint, keys } = alvo.toJSON();
      const { data, error } = await aguardarComPrazo(
        supabase.functions.invoke("send-push", {
          body: {
            title: `Aviso de teste — ${nomeDoApp}`,
            body: "Se você está lendo isto, o aviso de pedido novo chega neste aparelho.",
            // A mesma tela que o aviso real de pedido novo abre
            // (`notify-new-order`, `montarAviso`).
            url: "/admin-orders",
            tokens: [
              { endpoint, keys: { p256dh: keys?.p256dh, auth: keys?.auth } },
            ],
          },
        }),
        PRAZO_DA_EDGE_DE_ENVIO_DE_PUSH_MS,
        erroDeConsultaSemResposta,
      );
      const enviados = Number(data?.enviados);
      if (!error && enviados > 0) {
        setTeste("enviado");
      } else if (!error && data?.falhas?.some(falhaDePushSemConfirmacao)) {
        setTeste("sem-confirmacao");
      } else {
        setTeste("falhou");
      }
    } catch (erro) {
      setTeste(ehConsultaSemResposta(erro) ? "sem-resposta" : "falhou");
    } finally {
      emVoo.current.teste = false;
    }
  };

  const regiao = (
    titulo: string,
    icone: React.ReactNode,
    corpo: React.ReactNode,
  ) => (
    <section
      aria-label="Avisos de pedido novo neste aparelho"
      className="min-w-0 py-3"
    >
      <div className="flex items-start gap-3">
        <span className={TILE_DO_AVISO} aria-hidden="true">
          {icone}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-bold leading-snug text-white">
            {titulo}
          </h3>
          {corpo}
        </div>
      </div>
    </section>
  );

  if (inscricaoNova) {
    return regiao(
      "Avisos ligados neste aparelho",
      <BellRing className={`size-5 ${classeDoTexto("positivo")}`} />,
      <>
        <p className="mt-1 text-xs leading-relaxed text-zinc-200">
          Pronto: a partir de agora o pedido novo avisa neste aparelho. Quer
          conferir? Mande um aviso de teste.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            ref={botaoDeTesteRef}
            type="button"
            onClick={() => void mandarTeste()}
            disabled={teste === "enviando" || religando}
            className={BOTAO_PRIMARIO}
          >
            {teste === "enviando" ? "Enviando..." : "Mandar um aviso de teste"}
          </button>
          {teste === "falhou" ? (
            <button
              type="button"
              onClick={() => void religar()}
              disabled={religando}
              aria-busy={religando}
              className={BOTAO_SECUNDARIO}
            >
              {religando ? "Religando..." : "Ligar os avisos outra vez"}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => {
              setEncerrado(true);
              aoFechar?.();
            }}
            className={BOTAO_SECUNDARIO}
          >
            Pronto
          </button>
        </div>
        {teste === "enviado" ? (
          <p role="status" className="mt-3 text-xs text-emerald-400">
            Aviso de teste enviado. Ele deve aparecer neste aparelho em
            instantes. Se não aparecer, confira se as notificações do aparelho
            estão ligadas.
          </p>
        ) : null}
        {erroDeReligar ? (
          <p role="alert" className="mt-3 text-xs text-red-400">
            {erroDeReligar}
          </p>
        ) : teste === "falhou" ? (
          <p role="alert" className="mt-3 text-xs text-red-400">
            O aviso de teste não foi enviado. Os avisos podem não estar chegando
            neste aparelho: toque em Mandar um aviso de teste de novo ou ligue
            os avisos outra vez.
          </p>
        ) : null}
        {teste === "sem-confirmacao" ? (
          <p role="alert" className="mt-3 text-xs text-red-400">
            Não foi possível confirmar o envio do aviso de teste. Confira se o
            aviso apareceu neste aparelho antes de mandar outro teste.
          </p>
        ) : null}
        {teste === "sem-resposta" ? (
          <p role="alert" className="mt-3 text-xs text-red-400">
            Sem resposta da rede. O aviso pode ter chegado: confira o aparelho
            antes de tentar de novo.
          </p>
        ) : null}
        {teste === "sem-rede" ? (
          <p role="alert" className="mt-3 text-xs text-red-400">
            Sem internet agora. Conecte-se e toque de novo.
          </p>
        ) : null}
      </>,
    );
  }

  const situacao = situacaoDosAvisos({
    sondado,
    isSupported,
    permission,
    temInscricao: subscription !== null,
    ehApple: ehAparelhoDaApple(),
    instalado: estaComoAppInstalado(),
  });
  if (situacao === "sondando" || situacao === "ligados") return null;
  if (adiamentoEstaValendo(adiadoAte, Date.now())) return null;

  const agoraNao = (
    <button
      type="button"
      onClick={() => {
        setAdiadoAte(adiarOsAvisos(Date.now()));
        aoFechar?.();
      }}
      className={BOTAO_SECUNDARIO}
    >
      Agora não · ocultar por 7 dias
    </button>
  );
  const icone = <BellOff className={`size-5 ${classeDoTexto("atencao")}`} />;

  if (situacao === "instalar-no-ios") {
    return regiao(
      "Instalar no iOS",
      icone,
      <>
        <p className="mt-1 text-xs leading-relaxed text-zinc-200">
          Sem isso, a loja só vê o pedido quando você abre o painel. No iPhone e
          no iPad o aviso só chega com o app instalado na Tela de Início:
        </p>
        <ListaDePassos passos={PASSOS_PARA_INSTALAR_NO_IOS} />
        <div className="mt-3 flex flex-wrap gap-2">{agoraNao}</div>
      </>,
    );
  }

  if (situacao === "ios-antigo") {
    return regiao(
      "Atualize o iOS para receber avisos",
      icone,
      <>
        <p className="mt-1 text-xs leading-relaxed text-zinc-200">
          Sem isso, a loja só vê o pedido quando você abre o painel. O sistema
          deste iPhone ou iPad é antigo demais para receber avisos. Atualize o
          iOS (ou iPadOS) para a versão 16.4 ou mais nova, em Ajustes → Geral →
          Atualização de Software, e abra o app de novo.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">{agoraNao}</div>
      </>,
    );
  }

  if (situacao === "sem-suporte") {
    return regiao(
      "Sem suporte neste aparelho",
      icone,
      <>
        <p className="mt-1 text-xs leading-relaxed text-zinc-200">
          Sem isso, a loja só vê o pedido quando você abre o painel. Este
          navegador não consegue receber avisos. Abra o painel num navegador
          atualizado, como o Chrome, para ligar.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">{agoraNao}</div>
      </>,
    );
  }

  if (situacao === "bloqueado") {
    return regiao(
      "Bloqueado no navegador",
      icone,
      <>
        <p className="mt-1 text-xs leading-relaxed text-zinc-200">
          Sem isso, a loja só vê o pedido quando você abre o painel. Os avisos
          estão bloqueados neste aparelho. Para liberar:
        </p>
        <ListaDePassos
          passos={passosParaLiberarOsAvisos(
            { instalado: estaComoAppInstalado(), ehApple: ehAparelhoDaApple() },
            nomeDoApp,
          )}
        />
        <div className="mt-3 flex flex-wrap gap-2">{agoraNao}</div>
      </>,
    );
  }

  return (
    <section
      aria-label="Avisos de pedido novo neste aparelho"
      className="min-w-0 space-y-3 py-3"
    >
      <button
        type="button"
        onClick={() => void ligar()}
        disabled={ligando}
        aria-busy={ligando}
        aria-label={ligando ? "Ligando..." : "Ligar avisos neste aparelho"}
        className="flex min-h-12 w-full items-center gap-3 rounded-2xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:opacity-60"
      >
        <span aria-hidden="true" className={TILE_DO_AVISO}>
          {ligando ? (
            <RefreshCw className="size-5 animate-spin text-zinc-300" />
          ) : (
            <BellOff className={`size-5 ${classeDoTexto("atencao")}`} />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold text-white">
            {ligando ? "Ligando..." : "Ligar avisos neste aparelho"}
          </span>
          <span className="mt-0.5 block text-sm text-zinc-400">
            {ligando ? (
              "Aguarde a autorização deste aparelho."
            ) : (
              <EstadoComPonto
                tom="atencao"
                texto="Desligados — ative para receber pedidos"
                className="font-medium"
              />
            )}
          </span>
        </span>
        <ChevronRight
          className="size-4 shrink-0 text-zinc-400"
          aria-hidden="true"
        />
      </button>
      {ligando ? (
        <div
          aria-hidden="true"
          className="h-1 overflow-hidden rounded-full bg-white/5"
        >
          <div className="h-full w-1/3 animate-pulse bg-zinc-300" />
        </div>
      ) : null}
      {isOffline ? (
        <p className={`text-sm ${classeDoTexto("atencao")}`}>
          Avisos de pedidos indisponíveis. Conecte-se para ligar ou testar os
          avisos.
        </p>
      ) : null}
      {agoraNao}
      {erroDeLigar ? (
        <p role="alert" className="mt-3 text-xs text-red-400">
          {erroDeLigar}
        </p>
      ) : null}
    </section>
  );
}
