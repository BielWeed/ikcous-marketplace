import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { branding } from "@/config/branding";
import { useAuth } from "@/hooks/useAuth";
import { useQuestions } from "@/hooks/useQuestions";
import { marcarOperacaoSensivel } from "@/lib/atualizacao/operacao-sensivel";
import { iniciaisDaLoja } from "@/lib/iniciais-da-loja";
import { nomePublicoDe } from "@/lib/nome-publico";
import { nomeTemConteudoVisivel } from "@/lib/nome-visivel";
import { tempoRelativo } from "@/lib/tempo-relativo";
import {
  TETO_DA_RESPOSTA_DA_LOJA,
  avisoDoTetoDaRespostaDaLoja,
} from "@/lib/teto-da-resposta-da-loja";
import { cn } from "@/lib/utils";
import { Check, MessageSquare, Reply, Send } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { Answer, Question } from "@/hooks/useQuestions";
import type { View } from "@/types";

interface ProductQAProps {
  productId: string;
  /** Nome da loja (a Home já o tem); sem ele, o nome do build. */
  nomeDaLoja?: string;
  onNavigate?: (view: View, id?: string) => void;
}

export function ProductQA({
  productId,
  nomeDaLoja,
  onNavigate,
}: ProductQAProps) {
  const siglaDaLoja = iniciaisDaLoja(
    nomeDaLoja?.trim() || branding.appName,
    branding.appName,
  );
  const {
    questions,
    loading,
    error,
    tentandoDeNovo,
    haMaisPerguntas,
    carregandoMaisPerguntas,
    getQuestionsByProduct,
    carregarMaisPerguntas,
    addQuestion,
    addAnswer,
    subscribeToQuestions,
  } = useQuestions(productId);
  const { user, isAdmin, profile } = useAuth();
  const [newQuestion, setNewQuestion] = useState("");
  const [edicao, setEdicao] = useState<{
    id: string;
    versaoVista: Answer | null;
    conflito?: boolean;
  } | null>(null);
  const [replyText, setReplyText] = useState("");
  // Cada edição/abertura é uma intenção nova, mesmo voltando ao mesmo texto.
  const perguntaVersaoRef = useRef(0);
  const respostaVersaoRef = useRef(0);

  // A pergunta (até 500 caracteres) ou a resposta digitada só existe aqui:
  // instalar uma atualização recarrega o app e a apagaria. Enquanto houver
  // texto, a atualização espera; ao enviar/limpar/desmontar, a marca sai.
  const temTexto = newQuestion.trim() !== "" || replyText.trim() !== "";
  useEffect(() => {
    if (!temTexto) return;
    return marcarOperacaoSensivel("pergunta-em-digitacao");
  }, [temTexto]);

  useEffect(() => {
    getQuestionsByProduct(productId);

    const unsubscribe = subscribeToQuestions(() => {
      // Um evento pode chegar logo após a própria pergunta ser gravada.
      // Preserve a pergunta e o aviso até que esta releitura termine.
      getQuestionsByProduct(productId, { silencioso: true });
    }, productId);

    return () => {
      unsubscribe();
    };
  }, [productId, getQuestionsByProduct, subscribeToQuestions]);

  // Caça 4 (V3): trava de duplo envio. O ref vale já no segundo toque do mesmo
  // instante (o estado do React ainda não mudou); o estado só serve para
  // desligar o botão na tela.
  const perguntaEmVooRef = useRef(false);
  const [enviandoPergunta, setEnviandoPergunta] = useState(false);

  const handleAsk = async () => {
    if (!nomeTemConteudoVisivel(newQuestion) || perguntaEmVooRef.current)
      return;
    perguntaEmVooRef.current = true;
    setEnviandoPergunta(true);
    try {
      await enviarPergunta();
    } finally {
      perguntaEmVooRef.current = false;
      setEnviandoPergunta(false);
    }
  };

  // "Ver mais perguntas" (26/11/2026): a página lê só as mais recentes; as
  // antigas (já respondidas) vêm em levas. Mesma trava do envio: o ref vale
  // já no segundo toque do mesmo instante, antes de o carregando chegar.
  const verMaisEmVooRef = useRef(false);
  const handleVerMais = async () => {
    if (verMaisEmVooRef.current || carregandoMaisPerguntas) return;
    verMaisEmVooRef.current = true;
    try {
      await carregarMaisPerguntas(productId);
    } finally {
      verMaisEmVooRef.current = false;
    }
  };

  const enviarPergunta = async () => {
    // addQuestion devolve null quando o envio falha (o hook trata o erro
    // com toast e NÃO lança): limpar o campo incondicionalmente apagaria o
    // texto que a cliente acabou de escrever — em rede fraca ela perdia a
    // pergunta junto com o toast que some em segundos. Só limpa em sucesso,
    // o mesmo contrato que ReviewForm já usa.
    const versaoEnviada = perguntaVersaoRef.current;
    const enviada = await addQuestion({
      productId,
      question: newQuestion.trim(),
    });
    if (enviada && perguntaVersaoRef.current === versaoEnviada) {
      perguntaVersaoRef.current += 1;
      setNewQuestion("");
    }
  };

  const respostaEmVooRef = useRef(false);
  const [enviandoResposta, setEnviandoResposta] = useState(false);

  const handleReply = async (q: Question) => {
    if (
      edicao?.id !== q.id ||
      !nomeTemConteudoVisivel(replyText) ||
      respostaEmVooRef.current
    )
      return;
    let versaoVista = edicao.versaoVista;
    if (edicao.conflito) {
      // Um novo clique só confirma a versão que já apareceu na tela. Se a
      // releitura ainda não a trouxe, este clique apenas tenta ler de novo.
      const atual = q.answers.at(-1) ?? null;
      if (
        atual?.id === versaoVista?.id &&
        atual?.createdAt === versaoVista?.createdAt &&
        atual?.answer === versaoVista?.answer
      ) {
        void getQuestionsByProduct(productId, { silencioso: true });
        return;
      }
      versaoVista = atual;
    }

    respostaEmVooRef.current = true;
    setEnviandoResposta(true);
    try {
      const versaoEnviada = respostaVersaoRef.current;
      let conflito = false;
      const respondida = await addAnswer(
        {
          questionId: q.id,
          answer: replyText.trim(),
          versaoVista: versaoVista && {
            id: versaoVista.id,
            createdAt: versaoVista.createdAt,
            answer: versaoVista.answer,
          },
        },
        {
          onConflict: () => {
            conflito = true;
          },
        },
      );

      if (conflito) {
        setEdicao((aberta) =>
          aberta === edicao
            ? { ...edicao, versaoVista, conflito: true }
            : aberta,
        );
        void getQuestionsByProduct(productId, { silencioso: true });
        return;
      }
      if (respondida && respostaVersaoRef.current === versaoEnviada) {
        respostaVersaoRef.current += 1;
        setReplyText("");
        setEdicao(null);
      }
      void getQuestionsByProduct(productId, { silencioso: true });
    } catch (erro) {
      console.error("[ProductQA] Falha ao enviar resposta:", erro);
    } finally {
      respostaEmVooRef.current = false;
      setEnviandoResposta(false);
    }
  };

  const openReplyBox = (q: Question) => {
    // Guarda exatamente a resposta que preencheu o editor. Uma releitura
    // não muda essa versão nem o rascunho que o admin está digitando.
    const versaoVista = q.answers.at(-1) ?? null;
    respostaVersaoRef.current += 1;
    setReplyText(versaoVista?.answer ?? "");
    setEdicao({ id: q.id, versaoVista });
  };

  // Nome só com espaços não tem inicial (cai no "U"), e `Array.from` pega o
  // caractere inteiro — `charAt` partia emoji/símbolo astral ao meio.
  const getInitials = (name: string) => {
    const trimmed = name?.trim();
    if (!trimmed) return "U";
    const parts = trimmed.split(/\s+/);
    const primeira = Array.from(parts[0])[0];
    if (parts.length === 1) return primeira.toUpperCase();
    const ultima = Array.from(parts[parts.length - 1])[0];
    return (primeira + ultima).toUpperCase();
  };

  const handleNavigateToAuth = () => {
    // `requested` + `id` fazem o App (destinoPosLogin) devolver a pessoa ao
    // PRODUTO depois de entrar, em vez de largá-la no Perfil. `from` e
    // `haEntradaAntes` são os mesmos que o App grava em todo login que ele
    // abre (handleNavigate): sem eles, a troca da entrada de login não sabia
    // que a tela de trás era o produto, e o Voltar depois de entrar ia ao
    // Início em vez de voltar de onde a pessoa chegou ao produto.
    globalThis.history.pushState(
      {
        view: "auth",
        requested: "product-detail",
        id: productId,
        from: "product-detail",
        haEntradaAntes: Boolean(globalThis.history.state?.from),
      },
      "",
      "/auth",
    );
    globalThis.dispatchEvent(new PopStateEvent("popstate"));
  };

  return (
    <div
      className="mx-auto max-w-2xl space-y-6 lg:mx-0"
      data-produto-peca="perguntas"
    >
      {/* Header */}
      <div className="flex flex-col gap-1">
        <h2
          className={cn(
            "text-lg font-extrabold tracking-tight text-zinc-900",
            "lg:text-3xl",
          )}
        >
          Perguntas ao vendedor
        </h2>
      </div>

      {/* Ask Section */}
      {user ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleAsk();
          }}
        >
          <div className="relative flex items-center">
            <input
              id="qa-new-question"
              name="newQuestion"
              type="text"
              value={newQuestion}
              onChange={(e) => {
                perguntaVersaoRef.current += 1;
                setNewQuestion(e.target.value);
              }}
              placeholder="Escreva sua dúvida sobre o produto..."
              maxLength={500}
              aria-label="Sua dúvida sobre o produto"
              aria-describedby="qa-question-privacy qa-question-count qa-public-name"
              enterKeyHint="send"
              className="min-h-[52px] w-full rounded-full border border-border bg-background px-4 py-3 pr-16 text-base text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring md:text-sm"
            />
            <button
              type="submit"
              disabled={
                !nomeTemConteudoVisivel(newQuestion) || enviandoPergunta
              }
              className="absolute right-1 top-1 flex size-11 items-center justify-center rounded-full bg-foreground text-background hover:opacity-90 disabled:opacity-30"
              title="Enviar pergunta"
              aria-label="Enviar pergunta"
            >
              <Send className="size-3.5" />
            </button>
          </div>
          <p
            id="qa-question-count"
            aria-live="polite"
            className={cn(
              "mt-1 text-right text-xs text-muted-foreground",
              newQuestion.length >= 450 && "text-red-600",
            )}
          >
            {newQuestion.length}/500 caracteres
          </p>
          <p id="qa-question-privacy" className="text-xs text-muted-foreground">
            Sua pergunta fica visível para todos que visitam este produto. Não
            escreva telefone, e-mail nem outros dados pessoais.
          </p>
          <p id="qa-public-name" className="text-xs text-muted-foreground">
            {profile
              ? `Seu nome vai aparecer assim: ${nomePublicoDe(profile.full_name)}`
              : "A prévia do seu nome não está disponível agora."}
          </p>
        </form>
      ) : (
        <div
          data-produto-peca="convite"
          className="rounded-2xl border border-border bg-muted/30 p-4"
        >
          <h4 className="text-sm font-bold text-zinc-950">
            Quer tirar uma dúvida?
          </h4>
          <p
            className={cn(
              "mb-4 mt-1 max-w-[280px] text-xs leading-relaxed text-zinc-500",
              "lg:max-w-md lg:text-sm",
            )}
          >
            Faça login ou cadastre-se para enviar perguntas sobre este produto e
            receber notificações da nossa equipe.
          </p>
          <button
            onClick={handleNavigateToAuth}
            className="rounded-full bg-primary px-6 py-2.5 text-xs font-bold uppercase tracking-wider text-primary-foreground shadow-sm transition-all hover:opacity-90 active:scale-95 md:inline-flex md:min-h-10 md:items-center md:justify-center"
          >
            Entrar na Conta
          </button>
        </div>
      )}

      <p role="status" className="sr-only">
        {loading ? "Sincronizando conversas..." : ""}
      </p>
      {/* Questions Feed */}
      <div className="space-y-4">
        {/* Uma pergunta recém-enviada não substitui a lista que falhou. */}
        {error && (
          <div
            role="alert"
            className="flex flex-col items-center rounded-3xl border border-zinc-100 bg-gradient-to-b from-zinc-50/50 to-zinc-100/10 px-6 py-12 text-center shadow-sm"
          >
            <div className="mb-4 flex size-10 items-center justify-center rounded-full border border-amber-200/60 bg-amber-50 shadow-sm">
              <MessageSquare className="size-4 text-amber-500" />
            </div>
            <p className="text-sm font-bold tracking-tight text-zinc-900">
              {questions.length === 0
                ? "Não conseguimos carregar as perguntas"
                : "Não conseguimos carregar as outras perguntas"}
            </p>
            {questions.length === 0 && (
              <p className="mt-1 text-xs text-zinc-500">{error}</p>
            )}
            <button
              type="button"
              disabled={tentandoDeNovo}
              onClick={() =>
                getQuestionsByProduct(productId, {
                  silencioso: true,
                  tentativaManual: true,
                })
              }
              className="mt-4 rounded-full bg-zinc-900 px-6 py-2.5 text-xs font-bold uppercase tracking-wider text-white shadow-sm transition-all hover:opacity-90 active:scale-95 disabled:opacity-50"
            >
              {tentandoDeNovo ? "Tentando…" : "Tentar de novo"}
            </button>
          </div>
        )}
        {loading ? (
          <div aria-hidden="true" className="py-10 text-center">
            <div className="mx-auto mb-3 size-6 animate-spin rounded-full border-2 border-zinc-200 border-t-zinc-900" />
            <p className="text-xs font-bold uppercase tracking-widest text-zinc-600">
              Sincronizando conversas...
            </p>
          </div>
        ) : questions.length === 0 ? (
          !error && (
            <div className="rounded-2xl border border-border bg-muted/30 px-4 py-3">
              <p className="text-sm font-bold tracking-tight text-zinc-900">
                Sem perguntas ainda
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                Seja o primeiro a tirar uma dúvida!
              </p>
            </div>
          )
        ) : (
          questions.map((q, index) => (
            <div
              key={q.id}
              className="min-w-0 space-y-4 rounded-3xl border border-zinc-100 bg-white p-5 shadow-sm transition-all duration-300 duration-500 animate-in fade-in slide-in-from-bottom-4 hover:shadow-md"
              style={{ animationDelay: `${index * 50}ms` }}
            >
              {/* Question Header */}
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  {/* Decorativo: o botão do nome ao lado é o caminho do teclado
                      e do leitor de tela para o mesmo perfil; o clique do
                      mouse na foto continua levando até lá. */}
                  <div
                    aria-hidden="true"
                    onClick={() =>
                      onNavigate &&
                      q.userId &&
                      onNavigate("user-profile", q.userId)
                    }
                    className={
                      onNavigate && q.userId
                        ? "shrink-0 cursor-pointer select-none transition-transform duration-200 active:scale-95"
                        : "shrink-0"
                    }
                  >
                    <Avatar className="size-9 border border-zinc-200/50 shadow-sm transition-transform duration-300 hover:scale-105">
                      <AvatarImage
                        src={q.customerAvatar || undefined}
                        alt=""
                        className="object-cover"
                      />
                      <AvatarFallback className="flex select-none items-center justify-center bg-gradient-to-br from-zinc-100 to-zinc-200 text-xs font-bold text-zinc-700">
                        {getInitials(nomePublicoDe(q.customerName))}
                      </AvatarFallback>
                    </Avatar>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        onClick={() =>
                          onNavigate &&
                          q.userId &&
                          onNavigate("user-profile", q.userId)
                        }
                        role={onNavigate && q.userId ? "button" : undefined}
                        tabIndex={onNavigate && q.userId ? 0 : undefined}
                        onKeyDown={(e) => {
                          if (
                            onNavigate &&
                            q.userId &&
                            (e.key === "Enter" || e.key === " ")
                          ) {
                            e.preventDefault();
                            onNavigate("user-profile", q.userId);
                          }
                        }}
                        className={`min-w-0 truncate text-sm font-bold tracking-tight text-zinc-900 ${onNavigate && q.userId ? "-my-1 min-h-11 cursor-pointer leading-[2.75rem] hover:underline" : ""}`}
                      >
                        {nomePublicoDe(q.customerName)}
                      </span>
                      {q.isVerified && (
                        <span className="flex shrink-0 items-center gap-0.5 rounded-md border border-emerald-100/50 bg-emerald-50/70 px-1.5 py-0.5 text-xs font-bold uppercase tracking-wider text-emerald-700">
                          <Check className="size-2.5" />
                          Comprador
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <span
                  className={cn(
                    "shrink-0 text-xs font-medium uppercase tracking-wider text-zinc-600",
                    "lg:text-[11px] lg:text-zinc-500",
                  )}
                >
                  {tempoRelativo(q.createdAt)}
                </span>
              </div>

              {/* Question Text */}
              <p
                className={cn(
                  "break-words pl-12 text-xs font-medium leading-relaxed text-zinc-800 md:text-sm",
                  "lg:text-sm",
                )}
              >
                {q.question}
              </p>

              {/* Answers */}
              {q.answers.length > 0 && (
                <div className="space-y-3 border-t border-zinc-100 pt-3">
                  {q.answers.map((a) => (
                    <div
                      key={a.id}
                      className="group/answer relative flex gap-3 rounded-2xl border border-zinc-100 bg-zinc-50/60 p-4 text-xs transition-all duration-300 hover:bg-zinc-50/90"
                    >
                      <div className="flex-shrink-0">
                        <Avatar className="size-7 border border-zinc-950/10 shadow-sm">
                          <AvatarFallback className="flex select-none items-center justify-center bg-primary text-xs font-black text-primary-foreground">
                            {siglaDaLoja}
                          </AvatarFallback>
                        </Avatar>
                      </div>
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-black uppercase tracking-wider text-zinc-900">
                              Resposta da Equipe
                            </span>
                            <span className="flex size-4 select-none items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
                              ✓
                            </span>
                          </div>
                          <span className="text-xs font-medium uppercase tracking-wider text-zinc-600">
                            {tempoRelativo(a.createdAt)}
                          </span>
                        </div>
                        <p
                          className={cn(
                            "whitespace-pre-line break-words pl-0.5 font-medium italic leading-relaxed text-zinc-700",
                            "lg:text-sm",
                          )}
                        >
                          "{a.answer}"
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Admin Reply Action */}
              {isAdmin && (
                <div className="flex flex-col gap-2 border-t border-zinc-50 pt-2">
                  {edicao?.id === q.id ? (
                    <div className="space-y-2 duration-200 animate-in fade-in">
                      {edicao.conflito && (
                        <p role="alert" className="text-xs text-red-700">
                          Outra resposta foi salva enquanto você editava.
                          Confira antes de enviar de novo.
                        </p>
                      )}
                      <div className="relative">
                        <textarea
                          id={`qa-reply-${q.id}`}
                          name="replyText"
                          rows={3}
                          value={replyText}
                          onChange={(e) => {
                            respostaVersaoRef.current += 1;
                            setReplyText(e.target.value);
                          }}
                          placeholder="Escreva sua resposta oficial..."
                          maxLength={TETO_DA_RESPOSTA_DA_LOJA}
                          aria-label="Resposta oficial da loja"
                          aria-describedby={`qa-reply-count-${q.id}`}
                          className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 pr-10 text-xs transition-all placeholder:text-zinc-400 focus:border-primary focus:bg-white focus:outline-none focus:ring-1 focus:ring-primary"
                        />
                        <button
                          onClick={() => handleReply(q)}
                          disabled={
                            !nomeTemConteudoVisivel(replyText) ||
                            replyText.length > TETO_DA_RESPOSTA_DA_LOJA ||
                            enviandoResposta
                          }
                          aria-busy={enviandoResposta}
                          title={
                            q.answers.length > 0
                              ? "Salvar edição"
                              : "Enviar resposta"
                          }
                          aria-label={
                            q.answers.length > 0
                              ? "Salvar edição"
                              : "Enviar resposta"
                          }
                          className="absolute right-1.5 top-1.5 flex size-7 items-center justify-center rounded-lg bg-primary text-primary-foreground transition-all hover:bg-primary/90 active:scale-95 disabled:opacity-20"
                        >
                          <Send className="size-3" />
                        </button>
                      </div>
                      <p
                        id={`qa-reply-count-${q.id}`}
                        aria-live="polite"
                        className={cn(
                          "text-right text-xs text-muted-foreground",
                          replyText.length >= TETO_DA_RESPOSTA_DA_LOJA * 0.9 &&
                            "text-red-600",
                        )}
                      >
                        {replyText.length > TETO_DA_RESPOSTA_DA_LOJA
                          ? `${avisoDoTetoDaRespostaDaLoja}. `
                          : ""}
                        {replyText.length}/{TETO_DA_RESPOSTA_DA_LOJA} caracteres
                      </p>
                      <div className="flex justify-end">
                        <button
                          onClick={() => {
                            respostaVersaoRef.current += 1;
                            setEdicao(null);
                            setReplyText("");
                          }}
                          className="text-xs font-black uppercase tracking-widest text-zinc-600 transition-colors hover:text-red-500"
                        >
                          Cancelar
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      onClick={() => openReplyBox(q)}
                      className="group/reply flex w-fit items-center gap-1.5 text-xs font-black uppercase tracking-widest text-zinc-600 transition-all hover:text-zinc-900"
                    >
                      <Reply className="size-3 transition-transform group-hover/reply:-translate-x-0.5" />
                      {q.answers.length > 0
                        ? "Editar Resposta"
                        : "Responder Pergunta"}
                    </button>
                  )}
                </div>
              )}
            </div>
          ))
        )}
      </div>
      {!loading && questions.length > 0 && haMaisPerguntas && (
        <button
          type="button"
          onClick={() => void handleVerMais()}
          disabled={carregandoMaisPerguntas}
          aria-busy={carregandoMaisPerguntas}
          className="mt-4 min-h-11 w-full rounded-xl border border-zinc-200 px-4 text-sm font-bold text-zinc-900 transition-colors hover:bg-zinc-50 disabled:cursor-wait disabled:opacity-60"
        >
          {carregandoMaisPerguntas
            ? "Carregando perguntas..."
            : "Ver mais perguntas"}
        </button>
      )}
    </div>
  );
}
