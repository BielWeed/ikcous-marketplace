import {
  type DesfechoDoComprovanteDaVisitante,
  emailDaVisitanteValido,
  pedirComprovanteDaVisitante,
  reenviarComprovanteDaVisitante,
} from "@/lib/comprovante-da-visitante";
import { type FormEvent, useEffect, useRef, useState } from "react";

/**
 * O convite da tela "Pedido recebido!" para quem comprou SEM conta (lote 579):
 * deixar o e-mail para receber o comprovante e acompanhar o pedido. Opcional e
 * pedido UMA vez: depois que o e-mail fica no pedido (ou o banco recusa de vez),
 * o campo some e a frase diz o que aconteceu. Só "e-mail com formato errado" e
 * "não deu para guardar agora" deixam o campo para corrigir ou tentar de novo.
 *
 * Nunca diz que enviou o que não enviou: se o teto diário de e-mails da loja
 * barrar, a frase diz isso — e o e-mail continua guardado para o rastreio.
 */
// O caminho que existe hoje para a visitante: a tela "Meus pedidos" (no celular,
// a aba ao lado do Carrinho) e, nela, "Rastrear sem Conta" (OrderSearch).
const ONDE_ACOMPANHAR =
  "Com este e-mail você acompanha o pedido em “Meus pedidos”, na opção “Rastrear sem Conta”.";

// O e-mail JÁ está no pedido, mas o comprovante não saiu (ou não se sabe).
const MENSAGEM_GUARDADO = {
  teto_diario: `Seu e-mail ficou guardado, mas a loja atingiu o limite de e-mails de hoje e o comprovante não foi enviado. ${ONDE_ACOMPANHAR}`,
  sem_remetente:
    "Seu e-mail ficou guardado, mas a loja ainda não configurou o envio de e-mails, então o comprovante não foi enviado. Guarde o número do pedido para falar com a loja.",
  envio_falhou: `Seu e-mail ficou guardado, mas o comprovante não saiu agora. ${ONDE_ACOMPANHAR}`,
  sem_resposta: `Seu e-mail ficou guardado. Não deu para saber se o comprovante foi enviado: confira sua caixa de entrada e o spam. ${ONDE_ACOMPANHAR}`,
} as const;
const MENSAGEM_FORA_DO_PRAZO =
  "O prazo para informar o e-mail deste pedido acabou. Guarde o número do pedido para falar com a loja.";
const MENSAGEM_NAO_ACEITA =
  "Não foi possível guardar o e-mail neste pedido. Guarde o número do pedido para falar com a loja.";

const AVISO_FORMATO =
  "Confira o e-mail: ele precisa ter o formato nome@provedor.com.";
const AVISO_FALHA =
  "Não foi possível guardar o e-mail agora. Confira a conexão e tente de novo.";

function fraseFinal(desfecho: DesfechoDoComprovanteDaVisitante): string {
  if (desfecho.etapa === "enviado") {
    return `Pronto! Enviamos o comprovante para ${desfecho.email}. ${ONDE_ACOMPANHAR}`;
  }
  if (desfecho.etapa === "guardado_sem_envio") {
    return MENSAGEM_GUARDADO[desfecho.motivo];
  }
  return desfecho.motivo === "fora_do_prazo"
    ? MENSAGEM_FORA_DO_PRAZO
    : MENSAGEM_NAO_ACEITA;
}

const MAX_TENTATIVAS_REENVIO = 3;

export function ConviteDoComprovante({
  orderId,
}: Readonly<{ orderId: string }>) {
  const [email, setEmail] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [reenviando, setReenviando] = useState(false);
  const [tentativasReenvio, setTentativasReenvio] = useState(0);
  const [aviso, setAviso] = useState<string | null>(null);
  const [final, setFinal] = useState<DesfechoDoComprovanteDaVisitante | null>(
    null,
  );
  // Dois toques seguidos: o segundo não sai enquanto o primeiro está no ar.
  const emCurso = useRef(false);
  const montadoRef = useRef(true);
  const formularioRef = useRef<HTMLFormElement>(null);
  const areaFinalRef = useRef<HTMLDivElement>(null);
  const mensagemFinalRef = useRef<HTMLParagraphElement>(null);
  const focoEstavaNoFormularioRef = useRef(false);
  const focoEstavaNaAreaFinalRef = useRef(false);

  const podeReenviar =
    final?.etapa === "guardado_sem_envio" &&
    (final.motivo === "envio_falhou" || final.motivo === "sem_resposta") &&
    tentativasReenvio < MAX_TENTATIVAS_REENVIO;

  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!final) return;
    if (
      focoEstavaNoFormularioRef.current &&
      document.activeElement === document.body
    ) {
      mensagemFinalRef.current?.focus();
    }
    focoEstavaNoFormularioRef.current = false;

    if (
      !podeReenviar &&
      focoEstavaNaAreaFinalRef.current &&
      document.activeElement === document.body
    ) {
      mensagemFinalRef.current?.focus();
    }
    focoEstavaNaAreaFinalRef.current = false;
  }, [final, podeReenviar]);

  const enviar = async (evento: FormEvent<HTMLFormElement>) => {
    evento.preventDefault();
    if (emCurso.current) return;
    if (!emailDaVisitanteValido(email)) {
      setAviso(AVISO_FORMATO);
      return;
    }
    emCurso.current = true;
    setEnviando(true);
    setAviso(null);
    try {
      const desfecho = await pedirComprovanteDaVisitante(orderId, email);
      if (!montadoRef.current) return;
      if (desfecho.etapa === "nao_guardado") {
        if (desfecho.motivo === "email_invalido") {
          setAviso(AVISO_FORMATO);
          return;
        }
        if (desfecho.motivo === "falha") {
          setAviso(AVISO_FALHA);
          return;
        }
      }
      // Depois de remover o formulário, o body sozinho não distingue foco
      // perdido pela remoção de um clique que já ocorreu fora do formulário.
      const focoEstavaNoFormulario =
        formularioRef.current?.contains(document.activeElement) ?? false;
      focoEstavaNoFormularioRef.current = focoEstavaNoFormulario;
      setFinal(desfecho);
    } finally {
      emCurso.current = false;
      if (montadoRef.current) {
        setEnviando(false);
      }
    }
  };

  const reenviar = async () => {
    if (
      emCurso.current ||
      final?.etapa !== "guardado_sem_envio" ||
      (final.motivo !== "envio_falhou" && final.motivo !== "sem_resposta") ||
      tentativasReenvio >= MAX_TENTATIVAS_REENVIO
    ) {
      return;
    }
    emCurso.current = true;
    setReenviando(true);
    try {
      const desfecho = await reenviarComprovanteDaVisitante(
        orderId,
        final.email,
      );
      if (!montadoRef.current) return;
      const focoEstavaNaAreaFinal =
        areaFinalRef.current?.contains(document.activeElement) ?? false;
      focoEstavaNaAreaFinalRef.current = focoEstavaNaAreaFinal;
      if (desfecho.etapa === "guardado_sem_envio") {
        setTentativasReenvio((n) => n + 1);
      }
      setFinal(desfecho);
    } finally {
      emCurso.current = false;
      if (montadoRef.current) {
        setReenviando(false);
      }
    }
  };

  const formulario = !final && (
    <form
      ref={formularioRef}
      onSubmit={enviar}
      noValidate
      aria-labelledby="convite-comprovante-titulo"
      className="space-y-3 rounded-2xl border border-zinc-100 bg-zinc-50 p-4 text-left"
    >
      <p
        id="convite-comprovante-titulo"
        className="text-sm font-bold leading-snug text-zinc-900"
      >
        Quer receber o comprovante e acompanhar o pedido por e-mail?
      </p>
      <div>
        <label
          htmlFor="convite-comprovante-email"
          className="mb-1.5 ml-1 block text-[11px] font-bold uppercase tracking-wider text-zinc-500"
        >
          Seu e-mail (opcional)
        </label>
        <input
          id="convite-comprovante-email"
          type="email"
          inputMode="email"
          autoComplete="email"
          maxLength={254}
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            if (aviso) setAviso(null);
          }}
          placeholder="nome@provedor.com"
          aria-invalid={aviso === AVISO_FORMATO ? true : undefined}
          aria-describedby={aviso ? "convite-comprovante-aviso" : undefined}
          className="w-full rounded-xl border-2 border-transparent bg-white px-4 py-3 text-base font-medium text-zinc-800 outline-none transition-all focus:border-zinc-900 md:text-sm"
        />
        {aviso && (
          <p
            id="convite-comprovante-aviso"
            role="alert"
            className="ml-1 mt-1.5 text-xs font-bold text-red-700"
          >
            {aviso}
          </p>
        )}
      </div>
      <button
        type="submit"
        aria-disabled={enviando}
        className="flex min-h-12 w-full items-center justify-center rounded-xl bg-zinc-900 px-4 text-[11px] font-black uppercase tracking-widest text-white transition-colors hover:bg-zinc-900/90 aria-disabled:opacity-60"
      >
        {enviando ? "Enviando…" : "Receber por e-mail"}
      </button>
    </form>
  );

  return (
    <>
      {formulario}
      {/* A região já existe enquanto a resposta ainda não chegou. */}
      <div
        ref={areaFinalRef}
        className={
          final
            ? "space-y-3 rounded-2xl border border-zinc-100 bg-zinc-50 p-4 text-left"
            : undefined
        }
      >
        <p
          ref={mensagemFinalRef}
          tabIndex={final ? -1 : undefined}
          role="status"
          className={
            final
              ? "break-words text-sm font-medium leading-relaxed text-zinc-700"
              : "sr-only"
          }
        >
          {final ? fraseFinal(final) : null}
        </p>
        {podeReenviar && (
          <button
            type="button"
            onClick={reenviar}
            aria-disabled={reenviando}
            className="flex min-h-12 w-full items-center justify-center rounded-xl bg-zinc-900 px-4 text-[11px] font-black uppercase tracking-widest text-white transition-colors hover:bg-zinc-900/90 aria-disabled:opacity-60"
          >
            {reenviando ? "Enviando…" : "Tentar enviar de novo"}
          </button>
        )}
      </div>
    </>
  );
}
