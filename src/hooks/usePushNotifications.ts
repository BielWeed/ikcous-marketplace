import { chavePublicaVapid } from "@/config/configuracaoDaLoja";
import { useAuth } from "@/hooks/useAuth";
import { estaComoAppInstalado } from "@/lib/avisos-do-aparelho";
import {
  avisosEstavamLigados,
  esquecerAvisosLigados,
  liberarTentativaDeReligar,
  marcarAvisosLigados,
  reservarTentativaDeReligar,
} from "@/lib/avisos-ligados-do-aparelho";
import { dequemEAInscricao } from "@/lib/inscricao-de-push-da-conta";
import { nomeDaLoja } from "@/lib/nome-da-loja";
import { supabase } from "@/lib/supabase";
import { TIPO_INSCRICAO_DE_PUSH_TROCOU } from "@/lib/troca-da-inscricao-de-push";
import { PrazoEsgotado, comPrazo } from "@/utils/com-prazo";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

// `subscribe()` mistura DUAS famílias de erro que não têm nada a ver uma com
// a outra: a API de Push do navegador (permissão, suporte, serviço de push
// indisponível) e o Supabase (gravar a inscrição). Um catch só, mostrando
// `error.message`, apagava essa diferença e ainda vazava texto técnico cru
// (DOMException em inglês, ou a mensagem do Postgrest/RLS). A causa da
// PERMISSÃO é certa (o próprio código já checou o resultado); as outras duas
// são heterogêneas por dentro — o que se sabe com certeza é só a FAMÍLIA.
//
// A família "permissão" tem duas causas que NÃO são a mesma coisa, mesmo as
// duas fazendo `Notification.requestPermission()` resolver algo diferente de
// "granted": `denied` é decisão CONFIRMADA (a pessoa escolheu Bloquear, só
// se resolve nas configurações do navegador/aparelho); `default` é o balão
// fechado sem escolha nenhuma (permissão ainda PENDENTE) — mandar essa
// pessoa para configurações mostra "Perguntar", nada aparentemente errado,
// e ela nunca descobre que basta tocar de novo.
//
// Uma TERCEIRA causa de permissão só aparece DEPOIS de `requestPermission()`
// responder "granted": o SITE tem permissão, mas o APARELHO não deixa
// (`permissao_do_aparelho`). Achado de 28/09/2026 no Android: o site já
// tinha permissão no Chrome, então `requestPermission()` respondeu "granted"
// sem perguntar nada; o app instalado pela tela de início (uma WebAPK, que o
// Android trata como um app separado) estava com Notificações "Sem
// permissão" nas configurações do celular, e `subscribe()` lançou
// `AbortError: Registration failed - permission denied`. Página web nenhuma
// consegue ligar essa chave — o que se pode fazer é dizer onde ela está.
type PushSubscribeErrorOrigin =
  | "permissao_negada"
  | "permissao_pendente"
  | "permissao_do_aparelho"
  | "navegador"
  | "loja_sem_avisos"
  | "banco"
  | "limite_de_aparelhos"
  | "sem_conta";

// `NotAllowedError`, ou `AbortError` cujo texto diz "permission denied" — o
// segundo é o que um Chrome real lançou no caso medido (o nome é genérico e
// a causa só aparece na mensagem); em outros casos o nome vem como o
// primeiro. Sem diferenciar maiúsculas: o texto é da engine e não é
// contrato. Só conta como bloqueio do APARELHO com a permissão do SITE já
// "granted" (lida agora, não a de antes): com o site sem permissão a causa é
// outra e "o aparelho está bloqueando" seria palpite — cai em "navegador",
// como qualquer outro erro de `subscribe()`.
// Duck typing em vez de `instanceof`: só `name` e `message` importam.
function falhouPorPermissaoDoAparelho(erro: unknown): boolean {
  if (Notification.permission !== "granted") return false;
  if (typeof erro !== "object" || erro === null) return false;
  const { name, message } = erro as { name?: unknown; message?: unknown };
  if (name === "NotAllowedError") return true;
  return (
    name === "AbortError" &&
    typeof message === "string" &&
    message.toLowerCase().includes("permission denied")
  );
}

// A frase de "banco" honra o que o `postgrest-js` realmente garante: ele
// devolve `{ error }` em vez de lançar (`shouldThrowOnError: false`), então
// um erro aqui também cobre "a requisição chegou e só a resposta se
// perdeu" — nesse caso a gravação PODE ter acontecido de verdade. "Não foi
// possível salvar" mentiria nesse cenário; "não conseguimos confirmar" é
// verdade nos dois. O `upsert` é idempotente por `onConflict: "endpoint"`,
// então repetir converge — MAS só porque `subscribe()` (mais abaixo) só
// desfaz no navegador o que a PRÓPRIA chamada criou agora; se ele
// desfizesse uma inscrição já existente, o retry pegaria um endpoint novo
// e a convergência quebraria (a linha antiga ficaria órfã de verdade).
//
// A frase de "permissão" evita "configurações do site": esse rótulo não
// existe no iOS. Fora do modo instalado, o Safari nem expõe `PushManager`
// — `isSupported` já é `false` e a frase não chega a aparecer. No web app
// instalado na Tela de Início, a permissão mora em Ajustes do iOS →
// Notificações → o app, não em "configurações do site" — por isso o texto
// fala em "navegador ou aparelho", verdadeiro nas duas plataformas.
// `switch` exaustivo em vez de `Record` + indexação dinâmica: a indexação
// por chave `Identifier` (`MENSAGEM_POR_ORIGEM[origin]`) dispara
// `security/detect-object-injection` do eslint — sobe a catraca de warnings
// (551 -> 552, teto sem folga) e o repositório evita `eslint-disable` por
// política. O `switch` mantém a checagem de exaustividade do TypeScript
// sobre `PushSubscribeErrorOrigin` (falta um `case` e o build acusa) sem
// precisar de indexação nenhuma.
function mensagemDaOrigem(origin: PushSubscribeErrorOrigin): string {
  switch (origin) {
    case "permissao_negada":
      return "Você precisa permitir as notificações para recebê-las. Ative a permissão nas configurações de notificações do seu navegador ou do seu aparelho e tente de novo.";
    case "permissao_pendente":
      // Sem nome de botão de propósito: esta MESMA frase sai em duas telas
      // com controles de nomes diferentes ("Quero Receber!" no banner do
      // cliente, "Testar Recebimento Neste Aparelho" no painel). Nomear um
      // deles deixaria a frase falsa na outra tela — "de novo" já aponta
      // para o botão que a pessoa acabou de tocar.
      return "Toque de novo e escolha Permitir quando o navegador perguntar.";
    case "permissao_do_aparelho":
      // Duas frases porque o caminho é outro: o app instalado tem entrada
      // PRÓPRIA na lista de Apps do aparelho; na aba, quem tem a chave é o
      // navegador. "Aparelho" e não "celular": um tablet com o app instalado
      // cai neste mesmo ramo, e é a palavra que a frase de `permissao_negada`
      // já usa. Nenhuma cita Android ou iOS pelo nome, e a mesma regra do
      // caso acima vale: sem nome de botão (esta frase sai no banner e no
      // painel, com controles de nomes diferentes — a instrução é só tentar
      // de novo).
      //
      // O nome do app é o do MANIFESTO (`branding.appName` — a mesma fotografia
      // que preparou o HTML e o manifesto): é com ele que o app aparece na
      // lista de Apps do celular, e é lá que a pessoa vai procurá-lo. No
      // computador, o caminho usa as configurações do site. Já na aba, não
      // se adivinha o nome do navegador: "o seu navegador" vale para qualquer um.
      //
      // Medido no Android (Chrome e WebAPK). No iOS NÃO foi medido: lá a
      // permissão é do próprio web app instalado, e o Safari fora do modo
      // instalado nem expõe `PushManager` — que este ramo não chegue ao iOS é
      // inferência. Se chegar, a entrada "Apps" das Configurações só existe do
      // iOS 18 em diante.
      return estaComoAppInstalado()
        ? `O aparelho está bloqueando as notificações deste app. No computador, abra a loja no Chrome ou Edge: ícone ao lado do endereço → Configurações do site → Notificações → Permitir. No celular: Configurações → Apps → ${nomeDaLoja()} → Notificações; ative os avisos. Depois, tente de novo.`
        : "O aparelho está bloqueando as notificações do navegador. Abra as configurações do aparelho → Apps → o seu navegador → Notificações, ative e toque de novo.";
    case "navegador":
      return "Não foi possível ativar as notificações neste navegador. Tente novamente ou use um navegador atualizado.";
    case "loja_sem_avisos":
      // A chave pública de push vem da ficha da loja. Sem ela o problema é da
      // LOJA, não do aparelho: a frase de `navegador` ("use um navegador
      // atualizado") mandaria a pessoa trocar de navegador sem resolver nada.
      return "Esta loja ainda não tem os avisos configurados. Avise a loja.";
    case "banco":
      return "Não conseguimos confirmar que sua inscrição foi salva. Tente novamente em instantes.";
    case "limite_de_aparelhos":
      // O banco recusa o 11º aparelho com aviso ligado (20261396000000);
      // repetir não adianta. A cliente já tem botão de desligar em
      // `AvisosDoAparelhoDaCliente`, mas no painel (ou num aparelho antigo)
      // o caminho direto é tocar em "Sair" nele; se o aparelho foi perdido,
      // trocar a senha apaga as inscrições dos outros aparelhos.
      return "Você já tem 10 aparelhos recebendo avisos nesta conta. Toque em Sair num aparelho que você não usa mais, ou troque a senha, e tente de novo.";
    case "sem_conta":
      // A checagem que gera esta origem roda ANTES de
      // `Notification.requestPermission()` — de propósito: se lançasse
      // depois de pedir a permissão, o balão do navegador já teria sido
      // respondido e sumiria do banner nos próximos carregamentos mesmo
      // sem a pessoa nunca ter recebido nada. Lançando antes, a permissão
      // continua PENDENTE e ela pode tentar de novo depois de entrar.
      return "Para receber os avisos, entre na sua conta primeiro — é assim que a loja sabe para qual aparelho enviar.";
  }
}

class PushSubscribeError extends Error {
  readonly origin: PushSubscribeErrorOrigin;

  constructor(origin: PushSubscribeErrorOrigin, cause: unknown) {
    // `message` carrega a frase JÁ TRADUZIDA — a mesma que
    // `mensagemPorOrigem` devolveria — nunca o texto cru da causa. Antes
    // era o inverso, e uma classe cujo `.message` é justamente o texto que
    // este arquivo existe para esconder é uma armadilha: o primeiro
    // `toast.error(err.message)` futuro, no lugar do `mensagemPorOrigem`
    // correto, vazaria tudo de novo. O texto cru continua acessível em
    // `cause`, para quem precisar depurar.
    super(
      cause instanceof PrazoEsgotado
        ? "Sem resposta da rede. Confira se os avisos estão ligados antes de tentar de novo."
        : mensagemDaOrigem(origin),
    );
    this.name = "PushSubscribeError";
    this.origin = origin;
    this.cause = cause;
  }
}

function mensagemPorOrigem(error: unknown): string {
  if (error instanceof PushSubscribeError) {
    return error.message;
  }
  return "Não foi possível se inscrever para notificações. Tente novamente.";
}

// As duas origens de PERMISSÃO cuja frase é uma INSTRUÇÃO de vários passos
// (como liberar as notificações nas configurações do site ou do aparelho).
// O `<Toaster>` do app fecha todo aviso em 2500 ms
// (`src/components/ui/sonner.tsx`), e a pessoa não chega ao fim da frase
// antes de ela sumir. `permissao_pendente` é uma linha só ("Toque de novo…")
// e segue no padrão, como as demais origens.
function ehInstrucaoDePermissao(error: unknown): boolean {
  return (
    error instanceof PushSubscribeError &&
    (error.origin === "permissao_negada" ||
      error.origin === "permissao_do_aparelho")
  );
}

// `duration` passado no PRÓPRIO `toast.error` vence o do `<Toaster>` (sonner:
// `toast.duration || duration do Toaster`), então o resto do app não muda.
const DURACAO_DA_INSTRUCAO_DE_PERMISSAO_MS = 8000;

// O aviso de "desligou no aparelho, o servidor não confirmou" tem duas orações
// e uma ação: precisa do mesmo tempo de leitura da instrução de permissão.
const DURACAO_DO_AVISO_DE_DESLIGAR_MS = 8000;

// `navigator.serviceWorker.ready` NUNCA assenta (nem resolve, nem rejeita)
// enquanto não há service worker ativo: instalação que falhou na primeira
// visita, registro bloqueado. Sem prazo, a sonda ficava em "sondando" e o
// `subscribe()` pendurado depois de a permissão já ter sido gasta.
const PRAZO_DO_SERVICE_WORKER_MS = 10_000;
const PRAZO_DA_GRAVACAO_MS = 20_000;
// Limpeza/desfazer da inscrição no navegador (rollback após falha ou inscrição
// alheia): nunca pode segurar `mexendoNaInscricao` nem o botão em 4G pendurado.
const PRAZO_DA_DESINSCRICAO_DE_LIMPEZA_MS = 10_000;
// Tempo mínimo entre duas reconferências no servidor disparadas só pelo foco
// (evita consulta a cada alternância rápida; a volta da internet ou uma
// conferência que ficou "desconhecida" revalidam na hora).
const INTERVALO_RECONFERENCIA_NO_FOCO_MS = 60_000;
// Tempo mínimo entre retentativas silenciosas disparadas só pelo foco depois
// de uma falha transitória (o evento "online" retenta na hora).
const INTERVALO_RETENTATIVA_NO_FOCO_MS = 30_000;

const ORIGENS_NAO_RECUPERAVEIS_NO_RELIGAR = new Set<PushSubscribeErrorOrigin>([
  "sem_conta",
  "permissao_negada",
  "permissao_pendente",
  "permissao_do_aparelho",
  "limite_de_aparelhos",
  "loja_sem_avisos",
]);

function falhaDeReligarRecuperavel(error: unknown): boolean {
  if (error instanceof PushSubscribeError) {
    return !ORIGENS_NAO_RECUPERAVEIS_NO_RELIGAR.has(error.origin);
  }
  return true;
}

// Avisa as OUTRAS telas que usam este hook que o aparelho ligou ou desligou os
// avisos (cada tela tem o próprio estado): elas relêem a inscrição do navegador.
const EVENTO_INSCRICAO_MUDOU = "ikcous:push-inscricao-mudou";

// `origem` identifica a instância que mexeu: ela já sabe o que gravou e não
// precisa reler (a leitura dela só poderia atrasar-se em relação à escrita).
function avisarQueAInscricaoMudou(origem: symbol) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(EVENTO_INSCRICAO_MUDOU, { detail: origem }),
    );
  }
}

// Quantos ligar/desligar estão no ar neste aparelho (de QUALQUER instância do
// hook). Enquanto houver um, ninguém relê o navegador: a janela entre ele já ter
// a inscrição e o banco gravá-la é a mesma em que o balão fecha e o foco volta,
// e adotar a inscrição ali a deixaria no estado mesmo se a gravação falhar (que
// a desfaz). Quem terminou avisa as outras telas DEPOIS de baixar o contador.
let mexendoNaInscricao = 0;

// Troca a cada começo de ligar/desligar: a resposta de uma leitura que começou
// ANTES dele é descartada, senão ela apagaria o que a escrita acabou de gravar.
let versaoDeEscrita = 0;

// Quantas vezes a cliente DESLIGOU os avisos de propósito neste aparelho, de
// QUALQUER instância do hook. A geração de cada instância (`geracaoDaInscricao`)
// só invalida o que a própria instância começou; o desligar vem de uma tela e a
// conferência de dono ("esta inscrição é desta conta?") pode estar no ar em
// OUTRA, cuja resposta gravaria de volta o marcador de "avisos ligados" já
// apagado e deixaria o religar automático inscrever o aparelho de novo. Quem
// começa algo que pode gravar esse marcador anota este número e desiste se ele
// mudou. Só sobe; nunca é lido para decidir ligar.
let desligamentosDoAparelho = 0;

function comecarAMexerNaInscricao() {
  mexendoNaInscricao += 1;
  versaoDeEscrita += 1;
}

// Avisa TODAS as telas, sempre (deu certo, falhou ou estourou o prazo), que um
// ligar/desligar acabou: quem adiou a conferência de dono por causa dele a refaz
// agora, com o servidor já em dia. Diferente de `EVENTO_INSCRICAO_MUDOU`, não
// manda ninguém reler o navegador.
const EVENTO_MEXIDA_TERMINOU = "ikcous:push-mexida-terminou";

function terminarDeMexerNaInscricao(mudou: boolean, origem: symbol) {
  mexendoNaInscricao -= 1;
  if (mudou) avisarQueAInscricaoMudou(origem);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(EVENTO_MEXIDA_TERMINOU));
  }
}

function esperarServiceWorker(
  pronto: Promise<ServiceWorkerRegistration>,
): Promise<ServiceWorkerRegistration> {
  return new Promise((resolver, rejeitar) => {
    const relogio = setTimeout(
      () => rejeitar(new Error("prazo do service worker")),
      PRAZO_DO_SERVICE_WORKER_MS,
    );
    pronto.then(
      (registro) => {
        clearTimeout(relogio);
        resolver(registro);
      },
      (erro) => {
        clearTimeout(relogio);
        rejeitar(erro);
      },
    );
  });
}

// O guard de suporte precisa olhar as TRÊS peças que este hook toca — o
// container (`navigator.serviceWorker.ready`), `Notification` (permissão) e
// `PushManager` (inscrição). O teste ANTERIOR era `"serviceWorker" in
// navigator && "PushManager" in globalThis`, e o operador `in` só prova que
// a PROPRIEDADE existe, não que ela vale algo: `src/main.tsx` define
// `navigator.serviceWorker = undefined` como proteção de sandbox em
// headless/playwright/`disable_sw` (a propriedade continua existindo), o
// hook acreditava no suporte e o `await navigator.serviceWorker.ready`
// explodia como rejeição não tratada (pageerror no Chromium headless).
// Existir = ser `undefined`/`null` NÃO conta como existir.
function suporteRealDePush(): boolean {
  if (typeof navigator === "undefined") return false;
  const container: ServiceWorkerContainer | undefined = navigator.serviceWorker;
  return (
    container !== undefined &&
    container !== null &&
    typeof Notification !== "undefined" &&
    typeof globalThis.PushManager !== "undefined"
  );
}

// `cuidaDoCicloDeVida` (padrão `true`) liga os dois efeitos que mantêm os avisos
// vivos sem ninguém tocar em nada: o religar sozinho depois da limpeza do app e
// a gravação da inscrição que o navegador trocou. Os dois precisam rodar em UMA
// instância só por tela: dentro do painel quem cuida é `GuardaDosAvisosDoAparelho`
// (montada no AdminLayout, em qualquer tela do painel), e o cartão do Início e a
// tela de avisos passam `false` — senão haveriam dois ouvintes da mesma mensagem
// do service worker gravando a mesma inscrição. Fora do painel o padrão vale.
export function usePushNotifications({
  cuidaDoCicloDeVida = true,
}: { readonly cuidaDoCicloDeVida?: boolean } = {}) {
  const { user } = useAuth();
  const [subscription, setSubscription] = useState<PushSubscription | null>(
    null,
  );
  const [isSupported, setIsSupported] = useState(false);
  const [permission, setPermission] =
    useState<NotificationPermission>("default");
  // A sondagem do navegador (suporte, permissão, inscrição) já terminou? Antes
  // disso `subscription` é `null` só por não ter sido lido ainda, e quem
  // mostra "este aparelho não está inscrito" (o cartão do Início) o mostraria
  // por um instante também para o aparelho que ESTÁ inscrito.
  const [sondado, setSondado] = useState(false);
  const userId = user?.id ?? null;
  const geracaoDaInscricao = useRef(0);
  // Quem sou entre as telas que usam este hook (ver `avisarQueAInscricaoMudou`).
  const quemSou = useRef(Symbol("push"));
  // Só a SAÍDA DA TELA (desmontagem) não invalida uma ativação em andamento:
  // ela segue, grava e deixa o aparelho inscrito (outra instância pode estar
  // adotando a mesma inscrição). Trocar/sair de conta, sim, invalida.
  // Declarado ANTES do efeito da sonda: na desmontagem as limpezas rodam na
  // ordem de declaração, então este flag já está ligado quando a outra roda.
  const desmontandoRef = useRef(false);
  useEffect(() => {
    desmontandoRef.current = false;
    return () => {
      desmontandoRef.current = true;
    };
  }, []);
  // A inscrição que ESTA instância criou, e para qual conta — a verificação de
  // dono abaixo não a re-julga (só vale enquanto a conta for a mesma).
  const inscricaoCriadaAqui = useRef<{
    endpoint: string;
    userId: string;
  } | null>(null);
  const endpointAtualRef = useRef<string | null>(null);
  useEffect(() => {
    endpointAtualRef.current = subscription?.endpoint ?? null;
  }, [subscription]);
  // Controle de revalidação no servidor e retentativa de religar quando a rede
  // ou o foco voltam (achado 1: nunca ficar silenciosamente mudo após falha de
  // rede ou linha removida do banco).
  const ultimaConferenciaConfirmadaRef = useRef(0);
  const conferenciaPendenteRef = useRef(false);
  const falhaRecuperavelNoReligarRef = useRef(false);
  const ultimaTentativaDeReligarRef = useRef(0);
  const [tentativaDeReligar, setTentativaDeReligar] = useState(0);
  const [religarFalhou, setReligarFalhou] = useState(false);

  useEffect(() => {
    geracaoDaInscricao.current += 1;
    inscricaoCriadaAqui.current = null;
    ultimaConferenciaConfirmadaRef.current = 0;
    conferenciaPendenteRef.current = false;
    falhaRecuperavelNoReligarRef.current = false;
    ultimaTentativaDeReligarRef.current = 0;
    setReligarFalhou(false);
    // Desmontou no meio da sonda (StrictMode remonta, rota troca): as
    // promessas de `ready`/`getSubscription` continuam vivas e os
    // `setState` delas cairiam num componente que já não existe.
    let desmontado = false;

    const lerInscricao = async (registration: ServiceWorkerRegistration) => {
      try {
        const sub = await registration.pushManager.getSubscription();
        if (!desmontado) {
          setSubscription(sub);
          setSondado(true);
        }
      } catch {
        // A SONDA falhou; o estado da inscrição é DESCONHECIDO, e
        // desconhecido não é prova de falta de suporte — `subscribe()`
        // re-sonda com a própria tolerância a falha antes de decidir
        // qualquer coisa. Sem inscrição conhecida = `null`, sem rejeição
        // não tratada.
        if (!desmontado) {
          setSubscription(null);
          setSondado(true);
        }
      }
    };

    const checkSupport = async () => {
      setSondado(false);
      const supported = suporteRealDePush();
      setIsSupported(supported);

      if (!supported) {
        setSondado(true);
        return;
      }

      setPermission(Notification.permission);

      let registration: ServiceWorkerRegistration;
      let pronto: Promise<ServiceWorkerRegistration> | undefined;
      try {
        pronto = Promise.resolve(navigator.serviceWorker.ready);
        registration = await esperarServiceWorker(pronto);
      } catch {
        // `ready` rejeita quando o contexto não consegue entregar um
        // registro de Service Worker (headless com SW bloqueado, política
        // do navegador). Sem inscrição alcançável, push NÃO funciona aqui:
        // manter `isSupported === true` seria falso positivo — o banner
        // ofereceria um botão que só saberia falhar. Desmarcar o suporte é
        // o estado honesto, e a próxima montagem sonda de novo.
        if (!desmontado) {
          setIsSupported(false);
          setSubscription(null);
          setSondado(true);
        }
        // Estourou o prazo mas o serviço pode só estar instalando devagar
        // (rede ruim): se ele ligar depois, a sonda recomeça. `ready` que
        // rejeitou não tem o que recomeçar (o 2º argumento engole).
        void pronto?.then(
          (pronta) => {
            if (desmontado) return;
            setIsSupported(true);
            return lerInscricao(pronta);
          },
          () => undefined,
        );
        return;
      }

      await lerInscricao(registration);
    };

    checkSupport();
    return () => {
      desmontado = true;
      if (!desmontandoRef.current) geracaoDaInscricao.current += 1;
    };
    // `userId` na lista: quem entra ou sai da conta muda o que o navegador
    // tem (o Sair desinscreve o aparelho), então a sonda lê o navegador de
    // novo em vez de confiar no estado de antes. Sem troca de conta isto roda
    // uma vez, como sempre rodou.
  }, [userId]);

  // A permissão só era lida na sonda: quem bloqueou, liberou nas configurações
  // do aparelho e voltou ao app (ainda aberto) ficava com "denied" e sem o
  // convite até fechar e reabrir. Ao voltar à tela, relê. Forma funcional: não
  // depende do valor de `permission` capturado (e não renderiza se é igual).
  useEffect(() => {
    if (!isSupported) return;
    const reler = () => {
      if (document.visibilityState === "hidden") return;
      if (typeof Notification === "undefined") return;
      setPermission((atual) =>
        atual === Notification.permission ? atual : Notification.permission,
      );
    };
    document.addEventListener("visibilitychange", reler);
    window.addEventListener("focus", reler);
    return () => {
      document.removeEventListener("visibilitychange", reler);
      window.removeEventListener("focus", reler);
    };
  }, [isSupported]);

  // Cada tela que chama este hook tem o PRÓPRIO estado, e o convite do App e o
  // cartão da tela do sino são duas delas: a cliente ligava os avisos no cartão,
  // voltava ao Início e o convite ("Quero Receber!"), que só leu o navegador ao
  // montar, aparecia de novo. O que vale é a inscrição do NAVEGADOR, então toda
  // instância a relê quando (a) outra liga ou desliga (evento da janela) e (b)
  // o app volta ao foco. Não relê no meio de um ligar/desligar (ver
  // `mexendoNaInscricao`), e descarta a resposta que chega depois de outra
  // leitura mais nova desta tela ou de uma escrita (`versaoDeEscrita`).
  useEffect(() => {
    if (!isSupported) return;
    let desmontado = false;
    let ultimaLeitura = 0;
    const reler = async (motivo: "foco" | "online" | "outra-tela") => {
      if (mexendoNaInscricao > 0) return;
      const leitura = ++ultimaLeitura;
      const escrita = versaoDeEscrita;
      try {
        const registro = await esperarServiceWorker(
          Promise.resolve(navigator.serviceWorker.ready),
        );
        const sub = await registro.pushManager.getSubscription();
        if (
          desmontado ||
          mexendoNaInscricao > 0 ||
          versaoDeEscrita !== escrita ||
          ultimaLeitura !== leitura
        ) {
          return;
        }
        // Mesma inscrição: devolve o MESMO objeto, para não renderizar à toa.
        // Quando volta a internet ou o foco (após o intervalo ou depois de uma
        // conferência que ficou "desconhecida"), revalida se a linha segue no
        // servidor mesmo que o endpoint local seja o mesmo.
        const mesmaInscricao =
          sub !== null && sub.endpoint === endpointAtualRef.current;
        setSubscription((atual) =>
          atual?.endpoint === sub?.endpoint ? atual : sub,
        );
        if (sub !== null) {
          setReligarFalhou(false);
          if (
            mesmaInscricao &&
            (motivo === "online" ||
              (motivo === "foco" &&
                (conferenciaPendenteRef.current ||
                  Date.now() - ultimaConferenciaConfirmadaRef.current >=
                    INTERVALO_RECONFERENCIA_NO_FOCO_MS)))
          ) {
            setRefazerConferencia((n) => n + 1);
          }
        } else if (
          cuidaDoCicloDeVida &&
          userId &&
          falhaRecuperavelNoReligarRef.current &&
          avisosEstavamLigados(userId) &&
          (motivo === "online" ||
            (motivo === "foco" &&
              Date.now() - ultimaTentativaDeReligarRef.current >=
                INTERVALO_RETENTATIVA_NO_FOCO_MS))
        ) {
          falhaRecuperavelNoReligarRef.current = false;
          liberarTentativaDeReligar(userId);
          setTentativaDeReligar((n) => n + 1);
        }
        if (typeof Notification !== "undefined") {
          setPermission((atual) =>
            atual === Notification.permission ? atual : Notification.permission,
          );
        }
      } catch {
        // Sem leitura nada muda: o estado de antes segue valendo.
      }
    };
    const aoVoltar = () => {
      if (document.visibilityState === "hidden") return;
      void reler("foco");
    };
    const aoVoltarAInternet = () => {
      void reler("online");
    };
    const aoMudarEmOutraTela = (evento: Event) => {
      if ((evento as CustomEvent<unknown>).detail === quemSou.current) return;
      void reler("outra-tela");
    };
    window.addEventListener(EVENTO_INSCRICAO_MUDOU, aoMudarEmOutraTela);
    document.addEventListener("visibilitychange", aoVoltar);
    window.addEventListener("focus", aoVoltar);
    window.addEventListener("online", aoVoltarAInternet);
    return () => {
      desmontado = true;
      window.removeEventListener(EVENTO_INSCRICAO_MUDOU, aoMudarEmOutraTela);
      document.removeEventListener("visibilitychange", aoVoltar);
      window.removeEventListener("focus", aoVoltar);
      window.removeEventListener("online", aoVoltarAInternet);
    };
  }, [isSupported, userId, cuidaDoCicloDeVida]);

  // A inscrição do NAVEGADOR pode ser de OUTRA conta: quem estava logado antes
  // a gravou no nome dele e o navegador a mantém depois do Sair (celular da
  // família, aparelho da loja; e todo aparelho que saiu antes do Sair passar
  // a cancelá-la). Deixada assim, o banner não convida a conta nova (ele some
  // se há inscrição), o push dirigido a ela dá 0 inscrições, e o da conta
  // antiga cai neste aparelho. A RLS não deixa a conta nova tomar nem apagar
  // a linha da antiga — mas ela vê que NÃO tem linha própria com este
  // endpoint, e então desinscreve o navegador: a inscrição sai do estado, o
  // convite volta e o toque cria uma inscrição nova, dela (a permissão do
  // navegador já foi concedida, nada é perguntado de novo).
  //
  // Só roda com conta, e nunca sobre a inscrição que ESTA instância acabou de
  // criar (a de agora é desta conta). Consulta que falha = dono desconhecido =
  // não se destrói nada.
  //
  // E nunca no meio de um ligar/desligar (de QUALQUER tela): enquanto o
  // navegador já tem a inscrição e o servidor ainda não gravou a linha, "não
  // achei linha minha" é o estado normal de uma ativação em andamento, não prova
  // de que a inscrição é alheia — cancelar ali desligava o que a cliente acabou
  // de ligar, e a ativação ainda anunciava sucesso. Nesse caso a conferência é
  // adiada (e refeita quando o ligar/desligar termina, qualquer que seja o
  // resultado); se a resposta chega depois de um ter começado, ela é velha e a
  // conferência também é refeita.
  const conferenciaAdiada = useRef(false);
  const [refazerConferencia, setRefazerConferencia] = useState(0);
  useEffect(() => {
    const aoTerminarDeMexer = () => {
      if (mexendoNaInscricao > 0 || !conferenciaAdiada.current) return;
      conferenciaAdiada.current = false;
      setRefazerConferencia((n) => n + 1);
    };
    window.addEventListener(EVENTO_MEXIDA_TERMINOU, aoTerminarDeMexer);
    return () =>
      window.removeEventListener(EVENTO_MEXIDA_TERMINOU, aoTerminarDeMexer);
  }, []);
  useEffect(() => {
    if (!userId || !subscription) return;
    const criada = inscricaoCriadaAqui.current;
    if (
      criada &&
      criada.endpoint === subscription.endpoint &&
      criada.userId === userId
    ) {
      // Dispensa só a leitura imediata após criar; depois do intervalo de
      // reconferência, voltar ao foco ou à rede passa a conferir no servidor.
      inscricaoCriadaAqui.current = null;
      ultimaConferenciaConfirmadaRef.current = Date.now();
      conferenciaPendenteRef.current = false;
      return;
    }

    // Um ligar/desligar no ar: nem se pergunta ao servidor (a resposta agora não
    // vale). O fim dele (`EVENTO_MEXIDA_TERMINOU`) refaz esta conferência.
    if (mexendoNaInscricao > 0) {
      conferenciaAdiada.current = true;
      return;
    }

    let cancelado = false;
    const geracaoDaVerificacao = geracaoDaInscricao.current;
    const desligamentosNoInicio = desligamentosDoAparelho;
    const marcadorNoInicio = avisosEstavamLigados(userId);
    const escritaNoInicio = versaoDeEscrita;
    const verificar = async () => {
      const dono = await dequemEAInscricao(subscription.endpoint, userId);
      // Inscrição CONFIRMADA como desta conta = ela tem os avisos ligados neste
      // aparelho. É o que permite religar sozinho depois de uma limpeza do app
      // (ver `avisos-ligados-do-aparelho.ts`) também para quem ligou antes
      // deste marcador existir. Só se a pessoa não desligou no meio da consulta
      // — senão o marcador voltaria depois de apagado. Desligar muda a geração
      // DESTA instância e o contador do aparelho: o segundo cobre o desligar
      // que veio de OUTRA tela (cada uma tem a sua geração). Nenhum dos dois
      // enxerga o desligar de OUTRA ABA do navegador (outro JavaScript, outros
      // contadores): o único rastro dele é o marcador apagado do armazenamento
      // compartilhado, relido AGORA — havia marcador quando a conferência
      // começou e não há mais = consentimento retirado, nada se grava.
      const retiradoEmOutraAba =
        marcadorNoInicio && !avisosEstavamLigados(userId);
      if (
        !cancelado &&
        dono === "esta-conta" &&
        geracaoDaInscricao.current === geracaoDaVerificacao &&
        desligamentosDoAparelho === desligamentosNoInicio &&
        !retiradoEmOutraAba
      ) {
        ultimaConferenciaConfirmadaRef.current = Date.now();
        conferenciaPendenteRef.current = false;
        setReligarFalhou(false);
        liberarTentativaDeReligar(userId);
        marcarAvisosLigados(userId);
      }
      if (!cancelado && dono === "desconhecido") {
        conferenciaPendenteRef.current = true;
      }
      if (cancelado || dono !== "outra-conta") return;
      // Um ligar/desligar começou (e talvez já acabou) depois da consulta:
      // "sem linha minha" pode ser só a gravação que ainda não tinha chegado.
      // Não se cancela; refaz-se a conferência — que, se ele ainda está no ar,
      // se adia pela guarda do começo e espera o fim dele.
      if (versaoDeEscrita !== escritaNoInicio) {
        setRefazerConferencia((n) => n + 1);
        return;
      }
      geracaoDaInscricao.current += 1;
      try {
        await comPrazo(
          Promise.resolve(subscription.unsubscribe()),
          PRAZO_DA_DESINSCRICAO_DE_LIMPEZA_MS,
        );
      } catch (erro) {
        console.warn(
          "[push] Não foi possível soltar a inscrição alheia:",
          erro,
        );
      }
      if (!cancelado) {
        conferenciaPendenteRef.current = false;
        setSubscription(null);
        avisarQueAInscricaoMudou(quemSou.current);
      }
    };
    void verificar();
    return () => {
      cancelado = true;
    };
  }, [userId, subscription, refazerConferencia]);

  // `silencioso` é o religar automático depois de uma limpeza do app: NUNCA
  // pede permissão (só segue com a que já é "granted"), não mostra aviso nem
  // lança — a pessoa não tocou em nada, então não há a quem reclamar. O resto
  // do caminho é o mesmo do toque.
  const inscrever = useCallback(
    async (silencioso: boolean) => {
      if (!isSupported) return;
      // Lido AO VIVO, não do estado: a permissão pode ter mudado desde a sonda.
      if (silencioso && Notification.permission !== "granted") return;
      const geracaoDaAtivacao = geracaoDaInscricao.current;
      const desligamentosNoInicio = desligamentosDoAparelho;
      // O religar automático é o único que ninguém pediu agora: se a cliente
      // desligou os avisos (em QUALQUER tela) depois que ele começou, o desligar
      // vence e nada é inscrito nem marcado. O toque dela é outra coisa: é um
      // pedido novo, e vale o que ela fez por último. Desligar em OUTRA ABA não
      // mexe no contador daqui (outro JavaScript): o rastro é o marcador, que o
      // religar automático exige para começar e que o desligar apaga — sumiu,
      // o consentimento foi retirado.
      const desligouNoMeio = () =>
        silencioso &&
        (desligamentosDoAparelho !== desligamentosNoInicio ||
          (user !== null && !avisosEstavamLigados(user.id)));
      comecarAMexerNaInscricao();
      const escritaDestaChamada = versaoDeEscrita;
      let inscreveu = false;
      let prazoEsgotado = false;

      try {
        // `isSupported` é fotografia do INSTANTE da montagem; o toque pode
        // chegar muito depois (banner à espera de permissão, aba aberta há
        // dias) e o mundo muda: `src/main.tsx` desliga o serviceWorker em
        // contexto headless, navegadores/extensões desativam SW em runtime.
        // Sem esta revalidação, o `await navigator.serviceWorker.ready`
        // mais abaixo lançaria TypeError cru — e o pedido de PERMISSÃO já
        // teria sido consumido antes de descobrir que não há push nenhum.
        // Mesma família "navegador": não é decisão da pessoa, nem do banco.
        if (!suporteRealDePush()) {
          throw new PushSubscribeError(
            "navegador",
            new Error(
              "Suporte a Service Worker/Push ausente no ato da inscrição",
            ),
          );
        }

        // Escala etapa 3 (11/09/2026): a chave VAPID deixou de ser assada no
        // build e passa a vir da ficha da loja (banco de cada loja).
        const vapidPublicKey = chavePublicaVapid();

        if (!vapidPublicKey) {
          // Item 5 da revisão de 27/08/2026: isto devolvia `undefined` em
          // silêncio (nem toast, nem erro) — mesmo defeito que
          // `push-sem-conta-avisa-em-vez-de-calar.test.ts` já corrigiu para a
          // origem "sem_conta". Com o banner agora reaparecendo sempre que há
          // permissão concedida mas nenhuma inscrição salva, faltar a chave
          // deixava o tarjão "Quero Receber!" para sempre na tela, clicável e
          // inerte. Família própria ("loja_sem_avisos"): não é decisão da
          // pessoa (permissão), nem falha do banco, nem limite do navegador —
          // é a loja que não está configurada para inscrever ninguém, e
          // trocar de navegador não resolve.
          throw new PushSubscribeError(
            "loja_sem_avisos",
            new Error("VAPID Public Key não configurada nesta loja"),
          );
        }

        // Precisa ser ANTES de pedir a permissão do navegador: se a pessoa
        // não tem conta, pedir agora e lançar DEPOIS deixaria a permissão já
        // concedida — o balão só aparece enquanto ela está pendente, então
        // ele sumiria do banner sem ela nunca ter recebido nada.
        if (!user) {
          throw new PushSubscribeError(
            "sem_conta",
            new Error("Sem sessão de usuário para a inscrição"),
          );
        }

        // Religar sozinho só com a sessão confirmada no SERVIDOR: a senha
        // trocada em outro aparelho derruba a sessão, mas o token já emitido
        // aqui ainda gravaria a inscrição por até 1 h (celular roubado).
        if (silencioso) {
          const { data, error } = await comPrazo(
            Promise.resolve(supabase.auth.getUser()),
            PRAZO_DA_GRAVACAO_MS,
          );
          if (error || data.user?.id !== user.id) {
            throw error ?? new Error("Sessão não confirmada pelo servidor");
          }
        }

        // Silencioso: a permissão já é "granted" (conferida lá em cima) e nada
        // é perguntado — `requestPermission()` nem é chamado.
        const result: NotificationPermission = silencioso
          ? "granted"
          : await Notification.requestPermission();
        if (
          geracaoDaInscricao.current !== geracaoDaAtivacao ||
          desligouNoMeio()
        ) {
          return;
        }
        setPermission(result);

        if (result === "denied") {
          // Decisão CONFIRMADA — a pessoa escolheu Bloquear. Só se resolve
          // nas configurações do navegador/aparelho.
          throw new PushSubscribeError(
            "permissao_negada",
            new Error("Permissão de notificação negada"),
          );
        }

        if (result !== "granted") {
          // `result === "default"`: o balão do navegador foi fechado sem
          // escolher Permitir nem Bloquear. A permissão está PENDENTE, não
          // negada — mandar para configurações mostraria "Perguntar" e nada
          // aparentemente errado. Tocar de novo reabre o balão.
          throw new PushSubscribeError(
            "permissao_pendente",
            new Error("Permissão de notificação não respondida"),
          );
        }

        // Com prazo: sem service worker ativo `ready` não assenta nunca, e a
        // pessoa ficaria com o botão em "Ativando..." sem aviso nenhum. Família
        // "navegador", como qualquer outra falha de infraestrutura do aparelho.
        let registration: ServiceWorkerRegistration;
        try {
          registration = await esperarServiceWorker(
            Promise.resolve(navigator.serviceWorker.ready),
          );
        } catch (esperaFalhou) {
          throw new PushSubscribeError("navegador", esperaFalhou);
        }

        // `pushManager.subscribe()` com a MESMA `applicationServerKey` não
        // cria nada quando já existe uma inscrição viva — a spec (W3C Push
        // API, algoritmo de `subscribe()`, passo 11.6) compara as `options`
        // com as da inscrição existente e, se baterem, resolve a promessa com
        // a inscrição EXISTENTE. Sem saber disso, o `unsubscribe()` de erro do
        // banco (mais abaixo) destruiria uma inscrição que este fluxo nem
        // criou — cenário real: a pessoa já está inscrita, toca de novo em
        // "Testar Recebimento" ou no convite, e um blip passageiro no
        // Supabase apaga a inscrição que já funcionava.
        //
        // Falha ao sondar = estado DESCONHECIDO, e desconhecido não autoriza
        // destruir — falha fechada: assume que já existia (não desfaz). Try/
        // catch PRÓPRIO: se isto lançasse dentro do try grande, o erro
        // trocaria de família (viraria a mensagem genérica do catch externo)
        // em vez da família real ("banco"/"navegador") do que vier a seguir.
        let inscricaoJaExistiaAntesDestaChamada = true;
        try {
          const inscricaoExistente = await comPrazo(
            Promise.resolve(registration.pushManager.getSubscription()),
            PRAZO_DO_SERVICE_WORKER_MS,
          );
          inscricaoJaExistiaAntesDestaChamada = inscricaoExistente !== null;
        } catch {
          inscricaoJaExistiaAntesDestaChamada = true;
        }

        // Convert VAPID key from base64 to Uint8Array
        const padding = "=".repeat((4 - (vapidPublicKey.length % 4)) % 4);
        const base64 = (vapidPublicKey + padding)
          .replaceAll("-", "+")
          .replaceAll("_", "/");
        const rawData = globalThis.atob(base64);
        const outputArray = new Uint8Array(rawData.length);
        for (let i = 0; i < rawData.length; ++i) {
          outputArray[i] = rawData.codePointAt(i) || 0;
        }

        let newSubscription: PushSubscription;
        try {
          newSubscription = await comPrazo(
            Promise.resolve(
              registration.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: outputArray,
              }),
            ),
            PRAZO_DA_GRAVACAO_MS,
            () => {
              prazoEsgotado = true;
            },
            (tardia) => {
              // Chegou depois do prazo sem ser gravada no banco: desfaz só o
              // que esta tentativa criou e somente se nenhuma outra escrita
              // assumiu o aparelho depois.
              if (
                !inscricaoJaExistiaAntesDestaChamada &&
                versaoDeEscrita === escritaDestaChamada
              ) {
                void comPrazo(
                  Promise.resolve(tardia.unsubscribe()),
                  PRAZO_DA_DESINSCRICAO_DE_LIMPEZA_MS,
                )
                  .catch((unsubscribeError) => {
                    console.error(
                      "Falha ao desfazer inscrição tardia do navegador:",
                      unsubscribeError,
                    );
                  })
                  .finally(() => {
                    avisarQueAInscricaoMudou(Symbol("limpar inscrição tardia"));
                  });
              }
            },
          );
        } catch (subscribeError) {
          if (subscribeError instanceof PrazoEsgotado) {
            prazoEsgotado = true;
          }
          // Causa heterogênea (MDN: NotAllowedError, AbortError,
          // NotSupportedError… cada engine com o seu texto) — família
          // "navegador", frase genérica e honesta, não uma prescrição que só
          // serve para um subtipo. A EXCEÇÃO é a única que se reconhece com
          // certeza: o site tem permissão e o aparelho a nega (ver
          // `falhouPorPermissaoDoAparelho`). Nada é gravado nem desfeito aqui —
          // o erro acontece antes do `upsert` e a permissão do site fica como
          // está.
          throw new PushSubscribeError(
            falhouPorPermissaoDoAparelho(subscribeError)
              ? "permissao_do_aparelho"
              : "navegador",
            subscribeError,
          );
        }

        const desfazerInscricaoNova = async () => {
          if (inscricaoJaExistiaAntesDestaChamada) return;
          try {
            await comPrazo(
              Promise.resolve(newSubscription.unsubscribe()),
              PRAZO_DA_DESINSCRICAO_DE_LIMPEZA_MS,
            );
          } catch (unsubscribeError) {
            console.error(
              "Falha ao desfazer inscrição antiga do navegador:",
              unsubscribeError,
            );
          }
        };

        // `user` já foi garantido acima, antes de pedir a permissão —
        // capturado no fechamento desta chamada e imutável durante a
        // execução (closure de `useCallback`), então segue não-nulo aqui.
        const subJSON = newSubscription.toJSON();

        // A conta pode ter mudado enquanto o navegador criava a inscrição.
        if (
          geracaoDaInscricao.current !== geracaoDaAtivacao ||
          desligouNoMeio()
        ) {
          await desfazerInscricaoNova();
          return;
        }

        const { error } = await comPrazo(
          Promise.resolve(
            (supabase.from("push_subscriptions" as any) as any).upsert(
              {
                endpoint: subJSON.endpoint,
                p256dh: subJSON.keys?.p256dh,
                auth: subJSON.keys?.auth,
                user_id: user.id,
              },
              { onConflict: "endpoint" },
            ),
          ),
          PRAZO_DA_GRAVACAO_MS,
        ).catch((error) => ({ error }));
        prazoEsgotado = error instanceof PrazoEsgotado;

        // Sair e voltar à mesma conta também invalida a resposta antiga.
        if (
          geracaoDaInscricao.current !== geracaoDaAtivacao ||
          desligouNoMeio()
        ) {
          await desfazerInscricaoNova();
          return;
        }

        if (error) {
          // O navegador JÁ criou a inscrição — o que falhou foi salvar no
          // banco (RLS, coluna, o que for). Sem desfazer, o navegador fica
          // inscrito e o banco vazio: ninguém consegue enviar para esta
          // cliente, e a PRÓXIMA carga acha `getSubscription()` não-nulo —
          // o app acredita que ela está inscrita, esconde o convite para
          // sempre, e a permissão já concedida vira um beco sem saída.
          //
          // Mas só faz sentido desfazer o que ESTA chamada criou agora —
          // `inscricaoJaExistiaAntesDestaChamada` (ver sonda logo acima, antes
          // do `subscribe()`). Se já havia inscrição viva, `newSubscription`
          // É essa mesma inscrição (devolvida pela spec, não criada de novo);
          // desfazê-la destruiria algo que já funcionava, por causa de um erro
          // que não tem nada a ver com ela.
          //
          // Desfazer a inscrição RECÉM-CRIADA devolve um estado CONSISTENTE
          // (nem navegador, nem banco) e barato de repetir: a permissão do
          // SO/navegador já foi concedida, então tentar de novo não reabre o
          // balão. Contas dos dois lados, por escrito:
          //   - Se este `unsubscribe()` também falhar, sobra a MESMA
          //     inconsistência de antes do conserto — não fica pior, e o
          //     erro de banco ainda é reportado (catch abaixo).
          //   - Se o `error` acima for, na verdade, "a resposta se perdeu
          //     mas a gravação aconteceu" (ver comentário no topo do
          //     arquivo sobre o `postgrest-js`), desfazer aqui deixa uma
          //     linha órfã no banco — resíduo inofensivo NESSE caso
          //     específico: a inscrição era nova, então não existe cliente
          //     que dependia dela até agora; o provedor de push só para de
          //     conseguir entregar numa linha que ninguém usava.
          // O bem maior — a cliente conseguir se inscrever de verdade, em
          // vez de ficar invisível para sempre — vale mais que os dois
          // riscos acima, sem pagar o preço de destruir uma inscrição alheia.
          if (!inscricaoJaExistiaAntesDestaChamada) {
            geracaoDaInscricao.current += 1;
            try {
              await comPrazo(
                Promise.resolve(newSubscription.unsubscribe()),
                PRAZO_DA_DESINSCRICAO_DE_LIMPEZA_MS,
              );
            } catch (unsubscribeError) {
              console.error(
                "Falha ao desfazer inscrição do navegador após erro no banco:",
                unsubscribeError,
              );
            }
          }
          // Recusa do limite de aparelhos: o identificador estável vem no DETAIL.
          throw new PushSubscribeError(
            error.details === "push_limite_de_aparelhos"
              ? "limite_de_aparelhos"
              : "banco",
            error,
          );
        }

        inscricaoCriadaAqui.current = {
          endpoint: newSubscription.endpoint,
          userId: user.id,
        };
        ultimaConferenciaConfirmadaRef.current = Date.now();
        conferenciaPendenteRef.current = false;
        falhaRecuperavelNoReligarRef.current = false;
        setReligarFalhou(false);
        liberarTentativaDeReligar(user.id);
        setSubscription(newSubscription);
        inscreveu = true;
        // A inscrição está viva E gravada: daqui em diante, se uma limpeza do app
        // a derrubar, o app sabe que esta conta tinha os avisos ligados.
        marcarAvisosLigados(user.id);
        if (!silencioso) toast.success("Inscrição realizada com sucesso!");
        return newSubscription;
      } catch (error: any) {
        console.error("Error subscribing to push:", error);
        // Religar sozinho falhou: sem toast e sem lançar, mas marca o estado
        // para a faixa do painel avisar e retentar quando a rede ou o foco
        // voltarem (sem repetir a cada troca de tela).
        if (silencioso) {
          if (!desligouNoMeio() && !desmontandoRef.current) {
            ultimaTentativaDeReligarRef.current = Date.now();
            if (falhaDeReligarRecuperavel(error)) {
              falhaRecuperavelNoReligarRef.current = true;
            }
            setReligarFalhou(true);
          }
          return;
        }
        const mensagem = mensagemPorOrigem(error);
        if (ehInstrucaoDePermissao(error)) {
          toast.error(mensagem, {
            duration: DURACAO_DA_INSTRUCAO_DE_PERMISSAO_MS,
          });
        } else {
          toast.error(mensagem);
        }
        throw error;
      } finally {
        // No prazo esgotado TODAS as telas relêem, inclusive quem tentou:
        // a rede pode ter gravado e só perdido a resposta.
        terminarDeMexerNaInscricao(
          inscreveu || prazoEsgotado,
          prazoEsgotado ? Symbol("reler após prazo") : quemSou.current,
        );
      }
    },
    [isSupported, user],
  );

  const subscribe = useCallback(() => inscrever(false), [inscrever]);

  // Religar sozinho depois de uma limpeza do app que desregistrou o service
  // worker (e levou a inscrição junto). Só quando TUDO isto é verdade: há conta;
  // a sonda terminou e o aparelho está SEM inscrição; a permissão do navegador
  // já é "granted" (nada é perguntado); e esta conta tinha os avisos ligados
  // aqui (marcador — sem ele, quem desligou de propósito seria religada contra
  // a vontade, e quem nunca aceitou, inscrita). Uma tentativa por conta por
  // carregamento do app.
  useEffect(() => {
    if (tentativaDeReligar < 0) return;
    if (!cuidaDoCicloDeVida) return;
    if (!userId || !isSupported || !sondado || subscription !== null) return;
    if (permission !== "granted") return;
    if (!avisosEstavamLigados(userId)) return;
    if (!reservarTentativaDeReligar(userId)) return;
    void inscrever(true);
  }, [
    cuidaDoCicloDeVida,
    userId,
    isSupported,
    sondado,
    subscription,
    permission,
    inscrever,
    tentativaDeReligar,
  ]);

  // O navegador trocou a inscrição sozinho (`pushsubscriptionchange`) e o
  // Service Worker, que não tem a sessão para gravar, chama as janelas abertas
  // (`troca-da-inscricao-de-push.ts`). Grava a nova pelo caminho do religar
  // sozinho: só com conta, permissão já "granted" e o marcador desta conta
  // (quem desligou de propósito não é religada); nada é perguntado nem
  // mostrado. `subscribe` com a mesma chave devolve a inscrição que o SW já
  // criou, e o `upsert` por endpoint não duplica se mais de uma tela gravar.
  useEffect(() => {
    if (!cuidaDoCicloDeVida) return;
    if (!userId || !isSupported) return;
    const container = navigator.serviceWorker;
    if (typeof container?.addEventListener !== "function") return;
    const aoReceber = (evento: MessageEvent) => {
      const { data } = evento;
      if (typeof data !== "object" || data === null) return;
      if ((data as { tipo?: unknown }).tipo !== TIPO_INSCRICAO_DE_PUSH_TROCOU) {
        return;
      }
      if (!avisosEstavamLigados(userId)) return;
      void inscrever(true);
    };
    container.addEventListener("message", aoReceber);
    return () => container.removeEventListener("message", aoReceber);
  }, [cuidaDoCicloDeVida, userId, isSupported, inscrever]);

  // Devolve `true` quando o aparelho ficou sem inscrição (inclusive quando já
  // não havia, e quando o navegador cancelou mas o banco não confirmou: o
  // aparelho já parou de receber, e a tela já mostra isso) e `false` quando
  // falhou e a inscrição segue no navegador: o aviso passageiro é daqui, mas
  // quem chama precisa saber para não fingir que desligou.
  const unsubscribe = useCallback(async (): Promise<boolean> => {
    geracaoDaInscricao.current += 1;
    // Desligar é de propósito: invalida as conferências e religares que outras
    // telas deixaram no ar e esquece o marcador, antes de qualquer espera ou
    // falha, para nenhuma limpeza do app religar o que a pessoa desligou.
    desligamentosDoAparelho += 1;
    falhaRecuperavelNoReligarRef.current = false;
    conferenciaPendenteRef.current = false;
    setReligarFalhou(false);
    if (userId) {
      esquecerAvisosLigados(userId);
      liberarTentativaDeReligar(userId);
    }
    if (!subscription) return true;

    comecarAMexerNaInscricao();
    const escritaDestaChamada = versaoDeEscrita;
    let saiuDoNavegador = false;
    let confirmouNoBanco = false;
    let prazoNoNavegador = false;
    try {
      await comPrazo(
        Promise.resolve(subscription.unsubscribe()),
        PRAZO_DA_GRAVACAO_MS,
        () => {
          prazoNoNavegador = true;
        },
        () => {
          if (versaoDeEscrita === escritaDestaChamada) {
            avisarQueAInscricaoMudou(Symbol("reler após desligar tardio"));
          }
        },
      );
      saiuDoNavegador = true;

      // Remove from Supabase
      const { error } = await comPrazo(
        Promise.resolve(
          (supabase.from("push_subscriptions" as any) as any)
            .delete()
            .eq("endpoint", subscription.endpoint),
        ),
        PRAZO_DA_GRAVACAO_MS,
      );

      if (error) throw error;

      confirmouNoBanco = true;
      setSubscription(null);
      toast.success("Você não receberá mais notificações.");
      return true;
    } catch (error) {
      console.error("Error unsubscribing:", error);
      if (saiuDoNavegador) {
        // O navegador JÁ cancelou: o aparelho não recebe mais nada, mesmo que o
        // banco não tenha confirmado (a linha que sobrou aponta para um
        // endpoint morto, e o `send-push` a apaga na primeira resposta 404/410).
        // Deixar o estado como estava mostraria "Avisos ligados" e nenhum
        // botão de ligar para um aparelho que já não recebe. Esta tela também
        // lê o estado real (abaixo, a origem do aviso é nova para ela).
        setSubscription(null);
        toast.error(
          "Este aparelho já parou de receber os avisos, mas não deu para confirmar no servidor. Se voltar a receber, desligue de novo.",
          { duration: DURACAO_DO_AVISO_DE_DESLIGAR_MS },
        );
        return true;
      }
      if (error instanceof PrazoEsgotado) {
        toast.error(
          "Sem resposta da rede ao desligar os avisos. Confira se eles ainda estão ligados antes de tentar de novo.",
          { duration: DURACAO_DO_AVISO_DE_DESLIGAR_MS },
        );
      } else {
        toast.error("Erro ao cancelar inscrição");
      }
      return false;
    } finally {
      // Origem nova quando o navegador já cancelou e o banco não confirmou
      // (erro ou prazo esgotado), ou quando o próprio cancelamento no navegador
      // estourou o prazo: a atualização às outras telas NÃO exclui a própria,
      // que também relê o navegador.
      terminarDeMexerNaInscricao(
        saiuDoNavegador || prazoNoNavegador,
        confirmouNoBanco ? quemSou.current : Symbol("reler após desligar"),
      );
    }
  }, [subscription, userId]);

  const pushConfigurado = chavePublicaVapid() !== null;

  return {
    subscription,
    isSupported,
    pushConfigurado,
    permission,
    sondado,
    religarFalhou,
    avisosEsperados: Boolean(userId && avisosEstavamLigados(userId)),
    // Visitante que não entrou na conta: é a MESMA checagem (`!user`) que faz
    // o subscribe() recusar com a origem "sem_conta". Exposta para o banner
    // não convidar quem não consegue aceitar.
    semConta: !user,
    subscribe,
    unsubscribe,
  };
}
