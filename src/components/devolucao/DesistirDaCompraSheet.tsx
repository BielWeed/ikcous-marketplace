import { BotaoWhatsapp } from "@/components/ui/custom/BotaoWhatsapp";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useStore } from "@/contexts/StoreContext";
import { useAlturaDoTeclado } from "@/hooks/useAlturaDoTeclado";
import { useVoltarFechaAFolha } from "@/hooks/useVoltarFechaAFolha";
import { abrirWhatsapp } from "@/lib/abrir-whatsapp";
import { marcarOperacaoSensivel } from "@/lib/atualizacao/operacao-sensivel";
import { copiarParaClipboard } from "@/lib/copiar-para-clipboard";
import { formatarDataHoraBrasilia } from "@/lib/data-da-loja";
import { identidadeLegalDaLoja } from "@/lib/identidade-legal-da-loja";
import { lojaTemWhatsapp } from "@/lib/loja-tem-whatsapp";
import { aguardarComPrazo } from "@/lib/prazo-da-requisicao";
import { supabase } from "@/lib/supabase";
import {
  limparTelefoneBrasileiro,
  telefoneDaLojaParaExibicao,
} from "@/lib/telefone-br";
import { AlertTriangle, Check, Copy } from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";

const CAMPO =
  "min-h-12 w-full rounded-2xl border border-input bg-muted/30 px-3 py-2 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const ACAO =
  "flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-border px-3 py-2 text-center font-semibold";
const PRINCIPAL = `${ACAO} bg-foreground text-background disabled:opacity-50`;
const EXPLICACAO =
  "Pelo Código de Defesa do Consumidor, você pode desistir de uma compra feita pela internet em até 7 dias depois de receber o produto, sem precisar explicar o motivo. Envie o pedido abaixo: ele vai direto para a loja, que fala com você para combinar a devolução do produto e do dinheiro.";
const CONFIRMACAO =
  "A loja recebeu o seu pedido e vai falar com você pelo contato que você informou. Guarde o protocolo.";
const NUMERO_INVALIDO =
  "Use os 6 caracteres do número do pedido, como #A1B2C3.";
const CONTATO_INVALIDO =
  "Informe um WhatsApp com DDD ou o e-mail usado na compra.";
const SEM_RESPOSTA =
  "Não deu para confirmar o recebimento. Se precisar, fale com a loja antes de enviar de novo.";

type Resultado =
  | { protocolo: string; recebidaEm: string }
  | { limite: "cliente" | "loja"; numero: string };

function lerContato(valor: string) {
  const contato = valor.trim().toLowerCase();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contato)) {
    return { tipo: "email", valor: contato } as const;
  }
  if (!/^[+0-9()\s.-]+$/.test(contato)) return null;
  const digitos = contato.replaceAll(/\D/g, "");
  const semPais = /^(55)(0?[1-9][0-9]{9,10})$/.test(digitos)
    ? digitos.slice(2)
    : digitos;
  const semZero = semPais.startsWith("0") ? semPais.slice(1) : semPais;
  if (/^[1-9][0-9]{9,10}$/.test(semZero)) {
    return { tipo: "whatsapp", valor: semZero } as const;
  }
  return null;
}

interface Props {
  aberto: boolean;
  onFechar: () => void;
  voltarFoco: () => void;
  whatsappDaLoja?: string | null;
  /** Só vem quando quem abre a folha está com a conta aberta. */
  onVerMeusPedidos?: () => void;
}

export function DesistirDaCompraSheet({
  aberto,
  onFechar,
  voltarFoco,
  whatsappDaLoja,
  onVerMeusPedidos,
}: Props) {
  const { config } = useStore();
  const ids = useId();
  const titulo = useRef<HTMLHeadingElement>(null);
  const numeroInput = useRef<HTMLInputElement>(null);
  const contatoInput = useRef<HTMLInputElement>(null);
  const emEnvio = useRef(false);
  const [numero, setNumero] = useState("");
  const [contato, setContato] = useState("");
  const [motivo, setMotivo] = useState("");
  const [erro, setErro] = useState<"numero" | "contato" | "envio" | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [copiado, setCopiado] = useState("");
  const teclado = useAlturaDoTeclado();

  const protocolo = resultado && "protocolo" in resultado ? resultado : null;
  const teto = resultado && "limite" in resultado ? resultado : null;

  // Os campos e o protocolo só existem no estado desta folha: uma atualização
  // pendente recarregaria a página e apagaria tudo. Enquanto ela estiver aberta
  // com texto, envio em curso ou protocolo, a atualização espera; ao fechar, a
  // marca sai mesmo com o rascunho guardado, para não segurar para sempre.
  const desistenciaEmAndamento =
    aberto &&
    (enviando ||
      protocolo !== null ||
      numero.trim() !== "" ||
      contato.trim() !== "" ||
      motivo.trim() !== "");
  useEffect(() => {
    if (!desistenciaEmAndamento) return;
    return marcarOperacaoSensivel("desistencia-de-compra-sem-conta");
  }, [desistenciaEmAndamento]);

  function fechar() {
    if (emEnvio.current) return false;
    onFechar();
    setErro(null);
    if (resultado) {
      setNumero("");
      setContato("");
      setMotivo("");
      setResultado(null);
      setCopiado("");
    }
    return true;
  }

  function fecharPorGestoExterno() {
    if (emEnvio.current || protocolo) return false;
    return fechar();
  }
  const sairPorNavegacao = useVoltarFechaAFolha(
    aberto,
    fecharPorGestoExterno,
    true,
  );

  // A busca deste formulário só olha pedidos sem conta: compra feita com a
  // conta tem cancelamento e devolução na ficha, em "Meus pedidos".
  function irParaMeusPedidos() {
    if (!fechar()) return;
    sairPorNavegacao();
    onVerMeusPedidos?.();
  }

  async function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (emEnvio.current) return;

    const n = numero.replaceAll(/\s/g, "").toUpperCase();
    if (n && !/^#?[0-9A-F]{6}$/.test(n)) {
      setErro("numero");
      numeroInput.current?.focus();
      return;
    }
    const c = lerContato(contato);
    if (!c) {
      setErro("contato");
      contatoInput.current?.focus();
      return;
    }
    const limpo = n.replace(/^#/, "");
    emEnvio.current = true;
    setEnviando(true);
    setErro(null);
    try {
      const { data, error } = await aguardarComPrazo(
        Promise.resolve(
          supabase.rpc("registrar_desistencia_por_contato", {
            p_numero: limpo,
            p_contato_tipo: c.tipo,
            p_contato: c.valor,
            p_motivo: motivo.trim(),
          }),
        ),
        20_000,
        () => new Error(SEM_RESPOSTA),
      );
      if (error || !data || typeof data !== "object" || Array.isArray(data))
        throw new Error(SEM_RESPOSTA);

      if (
        data.limite === true &&
        (data.tipo === "cliente" || data.tipo === "loja")
      ) {
        setResultado({ limite: data.tipo, numero: limpo });
      } else if (
        data.ok === true &&
        typeof data.protocolo === "string" &&
        typeof data.recebida_em === "string" &&
        Number.isFinite(Date.parse(data.recebida_em))
      ) {
        setResultado({
          protocolo: data.protocolo,
          recebidaEm: data.recebida_em,
        });
      } else {
        throw new Error(SEM_RESPOSTA);
      }
      titulo.current?.focus();
    } catch {
      setErro("envio");
    } finally {
      emEnvio.current = false;
      setEnviando(false);
    }
  }

  const whatsapp = lojaTemWhatsapp(whatsappDaLoja)
    ? whatsappDaLoja
    : config.whatsappNumber;
  const temWhatsapp = lojaTemWhatsapp(whatsapp);
  const telefone = limparTelefoneBrasileiro(whatsapp);
  const email = identidadeLegalDaLoja(config)?.email;
  const arroba = email?.lastIndexOf("@") ?? -1;
  const destinoEmail = email
    ? `${encodeURIComponent(email.slice(0, arroba))}@${encodeURIComponent(email.slice(arroba + 1))}`
    : null;
  const assunto = `Desistência da compra${teto?.numero ? ` #${teto.numero}` : ""}`;

  return (
    <Sheet
      open={aberto}
      onOpenChange={(valor) => {
        if (!valor) fecharPorGestoExterno();
      }}
    >
      <SheetContent
        side="bottom"
        showCloseButton={!protocolo}
        className="mx-auto flex max-h-[90dvh] max-w-xl flex-col gap-0 rounded-t-3xl pb-[var(--safe-area-bottom,0px)]"
        style={
          teclado.altura > 0
            ? { bottom: teclado.altura, maxHeight: teclado.alturaVisivel }
            : undefined
        }
        onPointerDownOutside={(e) => {
          if (emEnvio.current || protocolo) e.preventDefault();
        }}
        onInteractOutside={(e) => {
          if (emEnvio.current || protocolo) e.preventDefault();
        }}
        onEscapeKeyDown={(e) => {
          if (emEnvio.current || protocolo) e.preventDefault();
        }}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          titulo.current?.focus();
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          voltarFoco();
        }}
      >
        <SheetHeader className="border-b border-border pr-14 text-left">
          <p className="text-sm font-medium text-muted-foreground">
            Pedido feito sem conta
          </p>
          <SheetTitle
            ref={titulo}
            tabIndex={-1}
            className="text-xl font-bold outline-none"
          >
            Quero desistir da compra
          </SheetTitle>
          <SheetDescription className="sr-only">
            Envie seu pedido de desistência diretamente à loja.
          </SheetDescription>
        </SheetHeader>

        {!resultado && (
          <form onSubmit={enviar} noValidate className="flex min-h-0 flex-col">
            <div className="space-y-4 overflow-y-auto overscroll-contain px-5 py-4">
              {onVerMeusPedidos && (
                <div className="space-y-2 rounded-2xl border-2 border-foreground p-3 text-sm leading-relaxed">
                  <p className="font-bold">Comprou entrando na sua conta?</p>
                  <p>
                    O cancelamento e a devolução ficam em Meus pedidos, dentro
                    da compra.
                  </p>
                  <button
                    type="button"
                    onClick={irParaMeusPedidos}
                    disabled={enviando}
                    className={PRINCIPAL}
                  >
                    Ir para Meus pedidos
                  </button>
                  <p className="text-muted-foreground">
                    Se o botão não aparecer lá, ou se comprou sem conta,
                    preencha o formulário abaixo.
                  </p>
                </div>
              )}
              <p className="rounded-2xl bg-muted/50 p-3 text-sm leading-relaxed">
                {EXPLICACAO}
              </p>
              <div className="space-y-1">
                <label
                  htmlFor={`${ids}-numero`}
                  className="block text-sm font-semibold"
                >
                  Número do pedido (se tiver)
                </label>
                <input
                  ref={numeroInput}
                  id={`${ids}-numero`}
                  className={CAMPO}
                  value={numero}
                  onChange={(e) => {
                    setNumero(e.target.value);
                    if (erro === "numero") setErro(null);
                  }}
                  maxLength={64}
                  autoCapitalize="characters"
                  spellCheck={false}
                  placeholder="#A1B2C3"
                  aria-invalid={erro === "numero" || undefined}
                  aria-describedby={`${ids}-dica${erro === "numero" ? ` ${ids}-erro-numero` : ""}`}
                />
                <p id={`${ids}-dica`} className="text-xs text-muted-foreground">
                  Aparece com # na tela de pedido concluído (ex.: #A1B2C3).
                </p>
                {erro === "numero" && (
                  <p
                    role="alert"
                    id={`${ids}-erro-numero`}
                    className="text-sm text-destructive"
                  >
                    {NUMERO_INVALIDO}
                  </p>
                )}
              </div>
              <div className="space-y-1">
                <label
                  htmlFor={`${ids}-contato`}
                  className="block text-sm font-semibold"
                >
                  WhatsApp ou e-mail usado na compra
                </label>
                <input
                  ref={contatoInput}
                  id={`${ids}-contato`}
                  className={CAMPO}
                  required
                  value={contato}
                  onChange={(e) => {
                    setContato(e.target.value);
                    if (erro === "contato") setErro(null);
                  }}
                  maxLength={254}
                  autoCapitalize="none"
                  spellCheck={false}
                  aria-invalid={erro === "contato" || undefined}
                  aria-describedby={
                    erro === "contato" ? `${ids}-erro-contato` : undefined
                  }
                />
                {erro === "contato" && (
                  <p
                    role="alert"
                    id={`${ids}-erro-contato`}
                    className="text-sm text-destructive"
                  >
                    {CONTATO_INVALIDO}
                  </p>
                )}
              </div>
              <div className="space-y-1">
                <label
                  htmlFor={`${ids}-motivo`}
                  className="block text-sm font-semibold"
                >
                  Motivo{" "}
                  <span className="font-normal text-muted-foreground">
                    (opcional)
                  </span>
                </label>
                <textarea
                  id={`${ids}-motivo`}
                  className={CAMPO}
                  rows={3}
                  maxLength={2000}
                  value={motivo}
                  onChange={(e) => setMotivo(e.target.value)}
                  placeholder="Se quiser, conte o que aconteceu."
                />
              </div>
            </div>
            <div className="space-y-2 border-t border-border px-5 py-4 text-center">
              {erro === "envio" && (
                <p role="alert" className="text-sm text-destructive">
                  {SEM_RESPOSTA}
                </p>
              )}
              <button type="submit" disabled={enviando} className={PRINCIPAL}>
                {enviando ? "Enviando…" : "Enviar pedido de desistência"}
              </button>
              <p className="text-xs text-muted-foreground">
                Você recebe um protocolo assim que enviar.
              </p>
            </div>
          </form>
        )}

        {protocolo && (
          <div className="space-y-4 overflow-y-auto p-5 text-center">
            <Check
              aria-hidden="true"
              className="mx-auto size-12 rounded-full bg-emerald-500/10 p-3 text-emerald-700 dark:text-emerald-400"
            />
            <h3 className="text-lg font-bold">
              Pedido de desistência recebido
            </h3>
            <div className="rounded-2xl border border-border bg-muted/30 p-4">
              <p className="text-xs uppercase tracking-widest text-muted-foreground">
                Seu protocolo
              </p>
              <p className="font-mono text-2xl font-bold">
                {protocolo.protocolo}
              </p>
              <p className="text-sm text-muted-foreground">
                Recebido em{" "}
                <time dateTime={protocolo.recebidaEm}>
                  {formatarDataHoraBrasilia(protocolo.recebidaEm)}
                </time>
              </p>
            </div>
            <button
              type="button"
              className={ACAO}
              onClick={async () => {
                setCopiado(
                  (await copiarParaClipboard(protocolo.protocolo))
                    ? "Protocolo copiado."
                    : "Não foi possível copiar. Selecione e copie o código acima.",
                );
              }}
            >
              <Copy aria-hidden="true" className="size-4" /> Copiar protocolo
            </button>
            {copiado && (
              <p role="status" className="text-sm">
                {copiado}
              </p>
            )}
            <p className="text-sm">{CONFIRMACAO}</p>
            <button type="button" className={PRINCIPAL} onClick={fechar}>
              Fechar
            </button>
          </div>
        )}

        {teto && (
          <div className="space-y-4 overflow-y-auto p-5 text-center">
            {(temWhatsapp || destinoEmail) && (
              <AlertTriangle
                aria-hidden="true"
                className="mx-auto size-12 rounded-full bg-amber-500/10 p-3 text-amber-700 dark:text-amber-400"
              />
            )}
            <p className="text-base font-semibold">
              {teto.limite === "cliente"
                ? "Os pedidos de desistência que você já enviou hoje estão com a loja. Ela vai falar com você."
                : "Não conseguimos receber o seu pedido agora. Tente de novo mais tarde."}
            </p>
            {temWhatsapp ? (
              <>
                <BotaoWhatsapp
                  className="w-full"
                  onClick={() => {
                    const destino =
                      telefone.length <= 11 ? `55${telefone}` : telefone;
                    abrirWhatsapp(
                      `https://wa.me/${destino}?text=${encodeURIComponent(assunto)}`,
                    );
                  }}
                >
                  Falar com a loja no WhatsApp
                </BotaoWhatsapp>
                <p className="text-sm text-muted-foreground">
                  WhatsApp da loja: {telefoneDaLojaParaExibicao(whatsapp)}
                </p>
              </>
            ) : destinoEmail ? (
              <a
                className={ACAO}
                href={`mailto:${destinoEmail}?subject=${encodeURIComponent(assunto)}`}
              >
                Escrever para a loja por e-mail
              </a>
            ) : null}
            <button type="button" className={ACAO} onClick={fechar}>
              Fechar
            </button>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
