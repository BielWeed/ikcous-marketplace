import { EntradaDaDesistencia } from "@/components/devolucao/EntradaDaDesistencia";
import { BotaoWhatsapp } from "@/components/ui/custom/BotaoWhatsapp";
import { useOrders } from "@/hooks/useOrders";
import { emailDoCampo } from "@/lib/aparar-email-colado";
import { marcarOperacaoSensivel } from "@/lib/atualizacao/operacao-sensivel";
import { copiarParaClipboard } from "@/lib/copiar-para-clipboard";
import { lojaTemWhatsapp } from "@/lib/loja-tem-whatsapp";
import { gravarRetratoDoConvidado } from "@/lib/retrato-do-convidado";
import {
  MENSAGEM_TELEFONE_ESTRANGEIRO,
  limparTelefoneBrasileiro,
  mascaraWhatsappBr,
  telefoneDaLojaParaExibicao,
  telefoneEstrangeiroNaEntrada,
} from "@/lib/telefone-br";
import { cn } from "@/lib/utils";
import type { Order, View } from "@/types";
import { haptic } from "@/utils/haptic";
import {
  ArrowRight,
  ChevronRight,
  Hash,
  KeyRound,
  Loader2,
  Mail,
  Package,
  Phone,
  User,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";

/**
 * O número do pedido aparece como "#3884BE" no comprovante e no WhatsApp
 * (src/lib/numero-do-pedido.ts). Quem copia assim não pode ser recusado por
 * causa do "#" (nem de espaço): tira os dois ANTES de conferir e de enviar —
 * o servidor continua recebendo só letras e números do ID.
 */
const limparFragmentoDoPedido = (valor: string) =>
  valor.replaceAll(/[#\s]/g, "");

// Os três critérios que habilitam o envio do código — os mesmos decidem se
// "Já tenho o código" aparece, para o botão nunca prometer o que o envio recusa.
const emailValido = (valor: string) =>
  Boolean(valor.trim()) && valor.includes("@");
const whatsappValido = (valor: string) =>
  valor.replaceAll(/\D/g, "").length >= 10;
const fragmentoValido = (valor: string) =>
  /^[0-9a-fA-F-]{6,36}$/.test(limparFragmentoDoPedido(valor));

// Campo Tinta: 16 px (o iPhone dá zoom abaixo disso), 48 px de altura. O
// texto digitado fica em caixa normal; só o rótulo-exemplo vem em maiúsculas.
const campo =
  "h-12 w-full rounded-[14px] border border-input bg-muted/40 pl-11 pr-4 text-base text-foreground placeholder:text-sm placeholder:text-muted-foreground transition-colors focus:border-foreground focus:outline-none focus:ring-1 focus:ring-foreground/20";

interface TrioDaConsulta {
  email: string;
  whatsapp: string;
  fragmento: string;
}

interface OrderSearchProps {
  onNavigate: (view: View) => void;
  title?: string;
  description?: string;
  onOrdersFound?: (orders: Order[]) => void;
  /**
   * WhatsApp da loja (`config.whatsappNumber`), para o aviso de quem comprou
   * sem conta. Opcional: sem ele (ou curto demais) o aviso vira só instrução.
   */
  whatsappDaLoja?: string | null;
  /**
   * Já nasce na aba "Rastrear sem Conta". Usado por "Consultar de novo" (a
   * CartView remonta a busca com este sinal): quem pediu para consultar outra
   * vez não quer cair de novo no convite de "Entrar".
   */
  abrirNoRastreio?: boolean;
  /**
   * Dentro da conta (27/11/2026): só o rastreio, sem a aba "Entrar na Conta"
   * (ela já entrou) e sem uma segunda leitura viva dos pedidos da conta — a
   * tela de pedidos já tem a dela; o envio e a conferência do código não
   * dependem dessa leitura.
   */
  somenteRastreio?: boolean;
}

export function OrderSearch({
  onNavigate,
  title = "Acesse sua conta",
  description = "Faça login para ver seu histórico completo automaticamente e gerenciar seus pedidos.",
  onOrdersFound,
  whatsappDaLoja,
  abrirNoRastreio = false,
  somenteRastreio = false,
}: OrderSearchProps) {
  const { generateOrderOtp, fetchOrdersByOtp, idDaConta } = useOrders(
    !somenteRastreio,
    false,
  );
  const [tab, setTab] = useState<"login" | "guest">(
    abrirNoRastreio || somenteRastreio ? "guest" : "login",
  );

  // Guest fields
  // ids únicos por instância: ligam cada rótulo visível ao seu campo.
  const idBase = useId();
  const idEmail = `${idBase}-email`;
  const idWhatsapp = `${idBase}-whatsapp`;
  const idFragmento = `${idBase}-fragmento`;
  const idDicaFragmento = `${idBase}-fragmento-dica`;
  const idErroCodigo = `${idBase}-codigo-erro`;
  const idErroWhatsapp = `${idBase}-whatsapp-erro`;
  const [email, setEmail] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [whatsappEstrangeiroErro, setWhatsappEstrangeiroErro] = useState(false);
  const [orderFragment, setOrderFragment] = useState("");
  const [otp, setOtp] = useState("");
  const [codigoIncompleto, setCodigoIncompleto] = useState(false);
  // O trio do envio que DEU CERTO. Durante a espera da rede os campos seguem
  // editáveis: a verificação confere contra o trio que pediu o código, não
  // contra o que está digitado agora. Só um envio com sucesso o fixa; "Voltar"
  // o solta (e "Já tenho o código", sem envio, usa os campos).
  const [trioEnviado, setTrioEnviado] = useState<TrioDaConsulta | null>(null);

  // Loading/Wizard states
  const [step, setStep] = useState<"request" | "verify">("request");
  const [isLoading, setIsLoading] = useState(false);
  const envioOtpEmCurso = useRef(false);
  const campoCodigo = useRef<HTMLInputElement>(null);
  const campoEmail = useRef<HTMLInputElement>(null);
  const focarEmailAoVoltar = useRef(false);
  // Número da consulta de código vigente. "Voltar", um novo envio ou verificação,
  // a saída da tela e a troca de conta na sessão (abaixo) o avançam: a resposta
  // de uma consulta antiga, ao chegar, vê que não é mais a vigente e não publica
  // pedido, não grava o retrato nem mexe no estado (o "carregando" agora é da
  // rodada nova, não da velha).
  const rodadaDaConsulta = useRef(0);
  // Rodada da verificação atualmente em voo (acoplada a `rodadaDaConsulta`):
  // bloqueia duplo submit síncrono na mesma rodada sem prender novas tentativas
  // depois de "Voltar" ou troca de conta (ambos avançam `rodadaDaConsulta`).
  const rodadaVerificacaoEmCurso = useRef<number | null>(null);

  useEffect(() => {
    if (step === "verify") {
      campoCodigo.current?.focus();
    } else if (focarEmailAoVoltar.current) {
      focarEmailAoVoltar.current = false;
      campoEmail.current?.focus();
    }
  }, [step]);

  useEffect(
    () => () => {
      rodadaDaConsulta.current += 1;
    },
    [],
  );

  // Os campos e a etapa do código só existem neste estado: ao trocar para o
  // app de e-mail para pegar o código, uma atualização pendente recarregaria
  // a página e apagaria tudo. Enquanto houver texto ou a etapa for `verify`,
  // a atualização espera; ao esvaziar ou sair da tela, a marca sai.
  const consultaEmAndamento =
    step === "verify" ||
    email.trim() !== "" ||
    whatsapp.trim() !== "" ||
    orderFragment.trim() !== "" ||
    otp.trim() !== "";
  useEffect(() => {
    if (!consultaEmAndamento) return;
    return marcarOperacaoSensivel("consulta-de-pedido-sem-conta");
  }, [consultaEmAndamento]);

  // Quem está na sessão (id da conta; `null` = sem conta). Se ele MUDA com a
  // consulta ainda voltando (outra pessoa entrou na conta dela em outra aba, ou
  // a conta saiu), a resposta é do pedido de quem consultou ANTES: a entrada da
  // outra conta já apagou o rastreio do aparelho, e gravar o retrato agora o
  // traria de volta, com nome e endereço, para a tela da conta nova. Avança a
  // rodada (a resposta velha não publica nem grava) e solta o "carregando" que
  // ela mantinha. Só o id conta: o mesmo usuário reemitido não descarta nada.
  const idDaContaVista = useRef(idDaConta);
  useEffect(() => {
    if (idDaContaVista.current === idDaConta) return;
    idDaContaVista.current = idDaConta;
    rodadaDaConsulta.current += 1;
    if (!envioOtpEmCurso.current) setIsLoading(false);
  }, [idDaConta]);

  const handleWhatsappChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (telefoneEstrangeiroNaEntrada(e.target.value)) {
      setWhatsappEstrangeiroErro(true);
      return;
    }
    if (whatsappEstrangeiroErro) setWhatsappEstrangeiroErro(false);
    const formatted = mascaraWhatsappBr(e.target.value, whatsapp);
    setWhatsapp(formatted);
  };

  const lojaAtendePorWhatsapp = lojaTemWhatsapp(whatsappDaLoja);
  const numeroDaLoja = telefoneDaLojaParaExibicao(whatsappDaLoja);
  const textoDoNumeroDaLoja = useRef<HTMLSpanElement>(null);

  const copiarNumeroDaLoja = async () => {
    if (await copiarParaClipboard(numeroDaLoja)) {
      toast.success("Copiado!");
      return;
    }

    const texto = textoDoNumeroDaLoja.current;
    const selecao = document.getSelection();
    if (texto && selecao) {
      const intervalo = document.createRange();
      intervalo.selectNodeContents(texto);
      selecao.removeAllRanges();
      selecao.addRange(intervalo);
    }
    toast.error(
      "Não foi possível copiar automaticamente. Copie o número manualmente.",
    );
  };

  // Quem comprou SEM conta só consegue rastrear aqui se deixou o e-mail
  // depois da compra (ConviteDoComprovante, migration 20261656000000). Sem
  // e-mail salvo, o aviso leva ao que funciona: falar com a loja. Mesmo
  // mecanismo de CheckoutView/SuccessView (wa.me com DDI 55, sem opener).
  const handleFalarComALoja = () => {
    if (!lojaAtendePorWhatsapp) return;
    let numero = limparTelefoneBrasileiro(whatsappDaLoja);
    if (numero.length === 10 || numero.length === 11) numero = `55${numero}`;
    const mensagem = fragmentoValido(orderFragment)
      ? `Olá! Fiz um pedido sem criar conta e quero acompanhar. O identificador do pedido é: ${limparFragmentoDoPedido(orderFragment)}`
      : "Olá! Fiz um pedido sem criar conta e quero acompanhar. Podem me ajudar a localizar o pedido?";
    globalThis.open(
      `https://wa.me/${numero}?text=${encodeURIComponent(mensagem)}`,
      "_blank",
      "noopener,noreferrer",
    );
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (envioOtpEmCurso.current) return;
    haptic.light();

    if (!emailValido(email)) {
      toast.error("Por favor, informe um e-mail válido.");
      return;
    }

    const cleanWhatsapp = whatsapp.replaceAll(/\D/g, "");
    if (!whatsappValido(whatsapp)) {
      toast.error("Por favor, informe um WhatsApp válido com DDD.");
      return;
    }

    // O ID do pedido deixou de ser opcional na AUTH-010 (#118). Enquanto ele
    // podia vir vazio, o `ILIKE '%' || fragmento` da RPC casava qualquer
    // pedido, e o código saía amarrado a nada. O mesmo mínimo de 6 e o mesmo
    // alfabeto de UUID são exigidos no banco — esta checagem é conveniência,
    // não a defesa.
    const fragmento = limparFragmentoDoPedido(orderFragment);
    if (!fragmentoValido(orderFragment)) {
      toast.error(
        "Informe ao menos os 6 últimos caracteres do ID do pedido, que estão no seu comprovante.",
      );
      return;
    }

    // Lido AGORA, no clique: é a este trio que o código fica amarrado.
    const trio: TrioDaConsulta = {
      email: email.trim().toLowerCase(),
      whatsapp: cleanWhatsapp,
      fragmento,
    };
    envioOtpEmCurso.current = true;
    // Um novo envio também abandona a verificação que ainda estivesse voltando.
    rodadaDaConsulta.current += 1;
    setIsLoading(true);
    try {
      const success = await generateOrderOtp(
        trio.email,
        trio.whatsapp,
        trio.fragmento,
      );
      if (success) {
        toast.success("Código de verificação enviado para seu e-mail!");
        setTrioEnviado(trio);
        setStep("verify");
      }
    } catch (error) {
      console.error(error);
    } finally {
      envioOtpEmCurso.current = false;
      setIsLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (rodadaVerificacaoEmCurso.current === rodadaDaConsulta.current) return;
    haptic.medium();

    if (otp.length < 6) {
      setCodigoIncompleto(true);
      return;
    }

    const rodada = ++rodadaDaConsulta.current;
    rodadaVerificacaoEmCurso.current = rodada;
    const vigente = () => rodada === rodadaDaConsulta.current;
    setIsLoading(true);
    try {
      // O mesmo trio que pediu o código: a verificação só alcança o código
      // do pedido que confere com ele (get_orders_by_otp_v2). Sem envio nesta
      // tela ("Já tenho o código"), valem os campos, que nesta etapa não mudam.
      const trio: TrioDaConsulta = trioEnviado ?? {
        email: email.trim().toLowerCase(),
        whatsapp: whatsapp.replaceAll(/\D/g, ""),
        fragmento: limparFragmentoDoPedido(orderFragment),
      };
      const foundOrders = await fetchOrdersByOtp(trio.email, otp.trim(), {
        whatsapp: trio.whatsapp,
        fragmento: trio.fragmento,
      });
      // A cliente tocou em "Voltar" (ou pediu outro código, ou saiu da tela)
      // enquanto a rede respondia: a consulta foi abandonada.
      if (!vigente()) return;
      if (foundOrders && foundOrders.length > 0) {
        toast.success(
          foundOrders.length === 1
            ? "1 pedido encontrado!"
            : `${foundOrders.length} pedidos encontrados!`,
        );
        // O cache é opcional: o código já foi validado no servidor.
        // Grava com o horário da consulta: é ele que deixa a tela dizer de
        // quando é o status (o retrato nunca atualiza sozinho).
        try {
          gravarRetratoDoConvidado(foundOrders);
        } catch {
          console.warn("Não foi possível guardar os pedidos nesta sessão.");
        }
        if (onOrdersFound) {
          onOrdersFound(foundOrders);
        }
      }
      // Achado C da revisão de 22/08/2026, fechado pelo B2 da revisão de
      // A2-fix3 (22/08/2026): NENHUM toast fixo aqui quando `foundOrders`
      // vem vazio. `fetchOrdersByOtp` (useOrders.ts) mostra o toast certo
      // para TODA causa que devolve `[]` — código errado (com a contagem de
      // tentativas restantes), bloqueio por excesso de tentativas, falha em
      // CHEGAR à verificação (rede caiu, servidor fora do ar —
      // `mensagemAmigavelErroOtp`), e também o caso raro de a verificação
      // ter dado certo sem sobrar pedido (corrida dentro da própria RPC —
      // ver o comentário no ramo `data.ok === true` de fetchOrdersByOtp).
      // Um segundo toast fixo aqui, sempre "verifique o código", era
      // CONTRADITÓRIO na falha de rede: mandava conferir um código que
      // nunca chegou a ser verificado. Um terceiro caso — o ramo defensivo
      // de useOrders.ts (resposta em formato de array cru, sem o envelope
      // `{ ok, orders }`) — está MORTO contra o banco vivo hoje: nenhuma FK
      // nem contrato de schema garante isso para sempre, então "morto hoje"
      // não é "morto para sempre"; quem for reabrir essa possibilidade tem
      // de reabrir o toast junto.
      // Nenhum teste do par prova as duas metades juntas (que o hook toasta
      // E que a tela não duplica) na mesma execução —
      // order-search-nao-repete-toast-de-erro-que-ja-foi-avisado.test.tsx
      // mocka `fetchOrdersByOtp` inteiro, então o toast interno do hook
      // nunca roda ali; ele prova só a metade "não duplica".
    } catch (error) {
      console.error(error);
    } finally {
      if (vigente()) {
        rodadaVerificacaoEmCurso.current = null;
        setIsLoading(false);
      }
    }
  };

  return (
    <div
      data-pedidos-consulta=""
      className="space-y-4 xs:space-y-6 lg:mx-auto lg:mb-6 lg:w-full lg:max-w-2xl"
    >
      <div
        data-pedidos-consulta-cartao=""
        className="rounded-[18px] border border-border bg-background p-4 text-foreground xs:p-6"
      >
        <div className="flex h-full flex-col">
          {/* Mode selector tab header */}
          {!somenteRastreio && (
            <div
              data-pedidos-consulta-modos=""
              className="mb-5 flex rounded-2xl bg-muted/40 p-1"
            >
              <button
                type="button"
                aria-pressed={tab === "login"}
                onClick={() => {
                  haptic.light();
                  setTab("login");
                }}
                className={cn(
                  "min-h-11 flex-1 rounded-xl text-sm font-semibold transition-colors",
                  tab === "login"
                    ? "bg-foreground text-background"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                Entrar na Conta
              </button>
              <button
                type="button"
                aria-pressed={tab === "guest"}
                onClick={() => {
                  haptic.light();
                  setTab("guest");
                }}
                className={cn(
                  "min-h-11 flex-1 rounded-xl text-sm font-semibold transition-colors",
                  tab === "guest"
                    ? "bg-foreground text-background"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                Rastrear sem Conta
              </button>
            </div>
          )}

          {tab === "login" ? (
            <div data-pedidos-consulta-entrar="" className="space-y-4">
              <div className="flex size-12 items-center justify-center rounded-[14px] bg-muted/40 text-foreground">
                <User className="size-6" />
              </div>
              <div>
                <h3 className="mb-2 text-xl font-bold tracking-tight">
                  {title}
                </h3>
                <p className="mb-4 text-base leading-relaxed text-muted-foreground">
                  {description}
                </p>
              </div>
              <button
                onClick={() => onNavigate("auth")}
                className="flex h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-foreground text-base font-semibold text-background transition-opacity hover:opacity-90 active:scale-[0.98]"
              >
                Entrar
                <ChevronRight className="size-4" />
              </button>
              <aside hidden data-pedidos-consulta-visao="">
                <Package aria-hidden="true" strokeWidth={1.35} />
                <strong>Do pedido à entrega</strong>
                <p>Consulte os detalhes de cada compra.</p>
              </aside>
            </div>
          ) : (
            <div className="space-y-4">
              {step === "request" && (
                <EntradaDaDesistencia
                  origem="rastreio"
                  whatsappDaLoja={whatsappDaLoja}
                />
              )}
              {step === "request" ? (
                <form
                  data-pedidos-consulta-dados=""
                  onSubmit={handleSendOtp}
                  className="space-y-4"
                >
                  <div>
                    <h3 className="mb-2 text-xl font-bold tracking-tight">
                      Rastrear Pedido
                    </h3>
                    <p className="mb-4 text-base leading-relaxed text-muted-foreground">
                      Preencha as informações do pedido para receber um código
                      de validação.
                    </p>
                  </div>

                  <div
                    data-pedidos-consulta-ajuda=""
                    className="space-y-2 rounded-[14px] border border-border p-3"
                  >
                    <p className="font-mono text-xs uppercase tracking-[0.12em] text-amber-700 dark:text-amber-400">
                      Comprou sem criar conta?
                    </p>
                    <p className="text-sm leading-relaxed text-muted-foreground">
                      Se você deixou seu e-mail depois da compra, use os campos
                      abaixo para receber o código e acompanhar o pedido. Se não
                      deixou e-mail, fale com a loja e informe o identificador
                      do pedido (aparece ao finalizar a compra). Use o contato
                      da loja que você já tem. Pedidos sem e-mail salvo não
                      aparecem aqui, seja para entrega ou retirada.
                      {lojaAtendePorWhatsapp
                        ? " Fale com a loja pelo WhatsApp."
                        : null}
                    </p>
                    {lojaAtendePorWhatsapp && (
                      <BotaoWhatsapp
                        className="h-auto min-h-12 whitespace-normal text-balance px-3 py-2 text-center text-sm"
                        onClick={() => {
                          haptic.light();
                          handleFalarComALoja();
                        }}
                      >
                        Falar com a loja no WhatsApp
                      </BotaoWhatsapp>
                    )}
                    {lojaAtendePorWhatsapp && (
                      <div className="space-y-1.5">
                        <p className="text-sm leading-relaxed text-muted-foreground">
                          WhatsApp da loja:{" "}
                          <span ref={textoDoNumeroDaLoja}>{numeroDaLoja}</span>
                        </p>
                        <button
                          type="button"
                          className="min-h-11 w-full text-center text-sm font-semibold text-foreground underline underline-offset-4"
                          onClick={() => void copiarNumeroDaLoja()}
                        >
                          Copiar número
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Rótulo VISÍVEL em cada campo: o texto de dica (placeholder)
                      some ao digitar e não é nome acessível confiável. Os
                      ícones ficam num wrapper `relative` só com o input, para
                      continuarem centrados no campo (o rótulo fica fora). */}
                  <div data-pedidos-consulta-campos="" className="space-y-3">
                    <div className="space-y-1.5">
                      <label
                        htmlFor={idEmail}
                        className="block text-sm font-medium text-foreground"
                      >
                        E-mail
                      </label>
                      <div className="relative">
                        <Mail className="absolute left-4 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                        <input
                          id={idEmail}
                          ref={campoEmail}
                          type="email"
                          required
                          autoComplete="email"
                          placeholder="SEU E-MAIL"
                          value={email}
                          onChange={(e) => setEmail(emailDoCampo(e))}
                          className={campo}
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor={idWhatsapp}
                        className="block text-sm font-medium text-foreground"
                      >
                        WhatsApp com DDD
                      </label>
                      <div className="relative">
                        <Phone className="absolute left-4 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                        <input
                          id={idWhatsapp}
                          type="tel"
                          required
                          autoComplete="tel"
                          inputMode="tel"
                          aria-invalid={whatsappEstrangeiroErro || undefined}
                          aria-describedby={
                            whatsappEstrangeiroErro ? idErroWhatsapp : undefined
                          }
                          placeholder="SEU WHATSAPP"
                          value={whatsapp}
                          onChange={handleWhatsappChange}
                          className={campo}
                        />
                      </div>
                      {whatsappEstrangeiroErro && (
                        <p
                          id={idErroWhatsapp}
                          role="alert"
                          className="text-sm text-destructive"
                        >
                          {MENSAGEM_TELEFONE_ESTRANGEIRO}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor={idFragmento}
                        className="block text-sm font-medium text-foreground"
                      >
                        Código do pedido
                      </label>
                      <div className="relative">
                        <Hash className="absolute left-4 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                        <input
                          id={idFragmento}
                          type="text"
                          required
                          minLength={6}
                          aria-describedby={idDicaFragmento}
                          placeholder="6 FINAIS DO ID DO PEDIDO"
                          value={orderFragment}
                          onChange={(e) => setOrderFragment(e.target.value)}
                          className={campo}
                        />
                      </div>
                      <p
                        id={idDicaFragmento}
                        className="text-xs text-muted-foreground"
                      >
                        Digite os 6 caracteres que aparecem depois de # no
                        comprovante da compra.
                      </p>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={isLoading}
                    className="flex h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-foreground text-base font-semibold text-background transition-opacity hover:opacity-90 active:scale-[0.98] disabled:opacity-55"
                  >
                    {isLoading ? (
                      <>
                        <Loader2 className="size-4 animate-spin" />
                        Gerando Código...
                      </>
                    ) : (
                      <>
                        Enviar Código
                        <ArrowRight className="size-4" />
                      </>
                    )}
                  </button>

                  {/* Quem recebeu o código e tocou em "Voltar" não consegue
                      pedir outro por 60 s (`muito_recente`) e aqui não há campo
                      para digitá-lo: este botão leva direto a ele, sem novo
                      envio. Só aparece com os três dados válidos, o mesmo
                      critério do envio. */}
                  {emailValido(email) &&
                    whatsappValido(whatsapp) &&
                    fragmentoValido(orderFragment) && (
                      <button
                        type="button"
                        onClick={() => {
                          haptic.light();
                          setStep("verify");
                        }}
                        className="min-h-11 w-full text-center text-sm font-semibold text-foreground underline underline-offset-4"
                      >
                        Já tenho o código
                      </button>
                    )}
                </form>
              ) : (
                <form
                  data-pedidos-consulta-codigo=""
                  onSubmit={handleVerifyOtp}
                  className="space-y-4"
                >
                  <h3 hidden data-pedidos-consulta-codigo-titulo="">
                    Confirme o código
                  </h3>
                  <div
                    data-pedidos-consulta-destino=""
                    className="flex items-center gap-2 rounded-[14px] border border-border p-3 text-amber-700 dark:text-amber-400"
                  >
                    <KeyRound className="size-4 flex-shrink-0" />
                    <span className="min-w-0 break-words text-sm font-medium">
                      {trioEnviado
                        ? `Código enviado para ${trioEnviado.email}`
                        : "Digite o código recebido por e-mail."}
                    </span>
                  </div>
                  {/* Pedido de visitante tem 2 envios de código por dia, e
                      cada reenvio gasta um (migration 20261680000000:34 e
                      :141; janela de até 24 h, :134). Mandar "reenviar" era
                      gastar a 2ª vaga à toa; falha de envio também a gasta. */}
                  <p data-pedidos-consulta-instrucoes="">
                    Não chegou? Confira o spam ou lixo eletrônico e espere
                    alguns minutos antes de pedir outro. Um pedido feito sem
                    conta tem só 2 envios de código por dia, e cada novo envio
                    conta, mesmo que repita o mesmo código. Por isso não toque
                    em Voltar e Enviar Código à toa. Se o envio falhar por um
                    instante, essa tentativa também pode ser gasta. Se já usou
                    os 2, o limite pode levar até 24 horas para liberar: fale
                    com a loja.
                  </p>

                  <div data-pedidos-consulta-digitos="" className="space-y-3">
                    <input
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      ref={campoCodigo}
                      required
                      aria-label="Código de 6 dígitos"
                      aria-invalid={codigoIncompleto || undefined}
                      aria-describedby={
                        codigoIncompleto ? idErroCodigo : undefined
                      }
                      placeholder="DIGITE O CÓDIGO DE 6 DÍGITOS"
                      value={otp}
                      // Sem `maxLength`: o navegador cortava o texto COLADO em
                      // 6 caracteres antes desta limpeza, e '123 456' ou
                      // '123-456' perdia o último dígito. O corte em 6 dígitos
                      // é daqui.
                      onChange={(e) => {
                        const digitos = e.target.value
                          .replace(/\D/g, "")
                          .slice(0, 6);
                        setOtp(digitos);
                        if (digitos.length === 6) setCodigoIncompleto(false);
                      }}
                      className="aria-invalid:border-destructive h-14 w-full rounded-[14px] border border-input bg-muted/40 text-center text-lg font-bold tracking-[0.3em] text-foreground transition-colors placeholder:text-sm placeholder:font-medium placeholder:tracking-normal placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
                    />
                    {codigoIncompleto && (
                      <p
                        id={idErroCodigo}
                        role="alert"
                        className="text-sm text-destructive"
                      >
                        O código de verificação deve conter 6 dígitos.
                      </p>
                    )}
                  </div>

                  <div data-pedidos-consulta-acoes="" className="flex gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        haptic.light();
                        // Abandona a verificação em andamento e solta o botão
                        // que ela mantinha em "carregando" (a menos que um envio
                        // de código, que tem o próprio fim, ainda esteja no ar).
                        rodadaDaConsulta.current += 1;
                        if (!envioOtpEmCurso.current) setIsLoading(false);
                        focarEmailAoVoltar.current = true;
                        setStep("request");
                        setOtp("");
                        setCodigoIncompleto(false);
                        setTrioEnviado(null);
                      }}
                      className="h-[52px] flex-1 rounded-2xl border border-solid border-border text-base font-semibold text-foreground transition-colors hover:bg-muted/40 active:scale-[0.98]"
                    >
                      Voltar
                    </button>
                    <button
                      type="submit"
                      disabled={isLoading}
                      className="flex h-[52px] flex-[2] items-center justify-center gap-2 rounded-2xl bg-foreground text-base font-semibold text-background transition-opacity hover:opacity-90 active:scale-[0.98] disabled:opacity-55"
                    >
                      {isLoading ? (
                        <>
                          <Loader2 className="size-4 animate-spin" />
                          Verificando...
                        </>
                      ) : (
                        <>
                          Verificar
                          <ChevronRight className="size-4" />
                        </>
                      )}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
