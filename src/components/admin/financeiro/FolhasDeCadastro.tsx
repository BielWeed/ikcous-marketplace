import { Check, Landmark, Lock, Tags } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";

import { LocalBufferedInput } from "@/components/admin/LocalBufferedInput";
import { CHAVE_DO_PAINEL } from "@/components/admin/chaveDoPainel";
import { CampoDeEscolha } from "@/components/admin/primitivos/lista-de-escolha/CampoDeEscolha";
import {
  RascunhosBufferizados,
  useRascunhosBufferizados,
} from "@/components/admin/rascunhos-bufferizados";
import { Switch } from "@/components/ui/switch";
import { salvarCategoria, salvarConta } from "@/hooks/useFinanceiro";
import {
  CATEGORIAS_SO_NOME,
  ErroDePrazoFinanceiro,
  type FormularioDaCategoria,
  type FormularioDaConta,
  TIPOS_DE_CONTA,
  ajudaDoGrupoDre,
  corpoDaContaEditada,
  ehFalhaDeRedeSemCodigo,
  fraseDeGravacaoSemConfirmacao,
  gruposDaNatureza,
  mensagemDeErroFinanceiro,
  rotuloDoGrupoDre,
  rotuloDoTipoDeConta,
  validarCategoria,
  validarConta,
} from "@/lib/financeiro";
import { cn } from "@/lib/utils";
import type {
  CategoriaFinanceira,
  ContaFinanceira,
  DataIso,
  NaturezaDaCategoria,
  TipoDeConta,
} from "@/types/financeiro";
import { FolhaFinanceira } from "./FolhaFinanceira";
import {
  CLASSE_BOTAO_PRIMARIO,
  CLASSE_CAMPO,
  CLASSE_CASCA_DO_CARTAO,
  CLASSE_ROTULO,
  Campo,
  EstadoDeErro,
  Segmentado,
  SeloFinanceiro,
  focarPrimeiroCampoComErro,
  useConfirmacaoFinanceira,
} from "./partes";

function Rodape({
  erro,
  enviando,
  bloqueado = false,
  aoSalvar,
}: {
  readonly erro: string | null;
  readonly enviando: boolean;
  /** Cadastro NOVO sem resposta no prazo: só fechar e conferir a lista. */
  readonly bloqueado?: boolean;
  readonly aoSalvar: () => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      {erro ? <EstadoDeErro mensagem={erro} /> : null}
      <button
        type="button"
        disabled={enviando || bloqueado}
        onClick={aoSalvar}
        className={CLASSE_BOTAO_PRIMARIO}
      >
        {enviando ? "Salvando…" : "Salvar"}
      </button>
    </div>
  );
}

function AvisoDeSistema({ texto }: { readonly texto: string }) {
  return (
    <p
      className={`flex items-start gap-2 p-3 text-xs text-zinc-400 ${CLASSE_CASCA_DO_CARTAO}`}
    >
      <Lock aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      {texto}
    </p>
  );
}

function LinhaDoInterruptor({
  id,
  rotulo,
  detalhe,
  ligado,
  desabilitado,
  aoMudar,
}: {
  readonly id: string;
  readonly rotulo: string;
  readonly detalhe: string;
  readonly ligado: boolean;
  readonly desabilitado: boolean;
  readonly aoMudar: (ligado: boolean) => void;
}) {
  return (
    <div
      className={`flex min-h-11 items-center justify-between gap-4 px-4 py-3 ${CLASSE_CASCA_DO_CARTAO}`}
    >
      <div className="min-w-0">
        <label htmlFor={id} className={CLASSE_ROTULO}>
          {rotulo}
        </label>
        <p className="text-xs font-medium text-zinc-400">{detalhe}</p>
      </div>
      <Switch
        id={id}
        checked={ligado}
        disabled={desabilitado}
        onCheckedChange={aoMudar}
        className={CHAVE_DO_PAINEL}
      />
    </div>
  );
}

/** Criar ou editar uma conta (onde o dinheiro mora). */
export function ContaFolha({
  conta,
  hoje,
  aoFechar,
  aoSalvar,
  aoSemResposta,
  aoMudarEnviando,
  aoMudarSujo,
}: {
  readonly conta: ContaFinanceira | null;
  readonly hoje: DataIso;
  readonly aoFechar: () => void;
  readonly aoSalvar: (mensagem: string) => void;
  /** A gravação ficou sem resposta (prazo ou rede): a tela relê a lista ao fechar a folha. */
  readonly aoSemResposta?: () => void;
  /** Avisa a view que há gravação no ar: enquanto dura, a folha não fecha. */
  readonly aoMudarEnviando?: (enviando: boolean) => void;
  readonly aoMudarSujo: (sujo: boolean) => void;
}) {
  const confirmarVisualmente = useConfirmacaoFinanceira();
  const [inicial] = useState<FormularioDaConta>(() => ({
    ...(conta ? { id: conta.id } : {}),
    nome: conta?.nome ?? "",
    tipo: conta?.tipo ?? "banco",
    saldoInicial: conta ? conta.saldoInicial.toFixed(2) : "",
    saldoInicialEm: conta?.saldoInicialEm ?? hoje,
    ativa: conta?.ativa ?? true,
  }));
  const [form, setForm] = useState(inicial);
  const formRef = useRef(inicial);
  const { registro: registroDeRascunhos, descarregarRascunhos } =
    useRascunhosBufferizados({ propagarAoPai: true });
  const [tentou, setTentou] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erroDoServidor, setErroDoServidor] = useState<string | null>(null);
  const trava = useRef(false);
  // Cadastro NOVO sem resposta no prazo pode ter sido criado: repetir criaria
  // outro. O Salvar fica parado até a lojista fechar e conferir a lista.
  const [semResposta, setSemResposta] = useState(false);
  const sistema = conta?.sistema ?? false;

  const sujo = JSON.stringify(form) !== JSON.stringify(inicial);
  useLayoutEffect(() => {
    aoMudarSujo(sujo);
  }, [sujo, aoMudarSujo]);

  const validacao = useMemo(() => validarConta(form, hoje), [form, hoje]);
  const erros = tentou && !validacao.ok ? validacao.erros : {};

  const atualizar = (parcial: Partial<FormularioDaConta>) => {
    const proximo = { ...formRef.current, ...parcial };
    formRef.current = proximo;
    setForm(proximo);
    if (!semResposta) setErroDoServidor(null);
  };

  async function salvar(nome?: string) {
    if (trava.current || semResposta) return;
    descarregarRascunhos();
    setTentou(true);
    const atual = formRef.current;
    const resultado = validarConta(
      nome === undefined ? atual : { ...atual, nome },
      hoje,
    );
    if (!resultado.ok) {
      const { erros: faltando } = resultado;
      const ids: string[] = [];
      if (faltando.nome) ids.push("fin-conta-nome");
      if (faltando.saldoInicial) ids.push("fin-conta-saldo");
      if (faltando.saldoInicialEm) ids.push("fin-conta-data");
      focarPrimeiroCampoComErro(ids);
      return;
    }
    trava.current = true;
    aoMudarEnviando?.(true);
    setEnviando(true);
    try {
      // Só o que ela mexeu viaja; `resultado.payload` (inteiro) só alimenta o aviso.
      await salvarConta(
        corpoDaContaEditada(resultado.payload, validarConta(inicial, hoje)),
      );
      confirmarVisualmente({
        titulo: conta ? "Conta atualizada." : "Conta criada.",
        descricao: resultado.payload.nome,
        valor: resultado.payload.saldo_inicial,
        rotuloValor: "Saldo inicial",
        linhas: [
          {
            rotulo: "Tipo",
            texto: rotuloDoTipoDeConta(resultado.payload.tipo),
          },
          {
            rotulo: "Saldo inicial em",
            texto: resultado.payload.saldo_inicial_em
              .split("-")
              .reverse()
              .join("/"),
          },
          {
            rotulo: "Conta ativa",
            texto: resultado.payload.ativa ? "Sim" : "Não",
          },
        ],
      });
      aoSalvar(conta ? "Conta atualizada." : "Conta criada.");
    } catch (erro) {
      // Conta NOVA com a resposta perdida (prazo ou queda de rede sem código):
      // pode ter sido criada, e repetir criaria outra com o saldo inicial em
      // dobro. Editar (com id) repete sem risco: atualiza a mesma linha.
      const redeCaiu = !conta && ehFalhaDeRedeSemCodigo(erro);
      if (erro instanceof ErroDePrazoFinanceiro || redeCaiu) {
        aoSemResposta?.();
        if (!conta) setSemResposta(true);
      }
      setErroDoServidor(
        redeCaiu
          ? fraseDeGravacaoSemConfirmacao(
              "a conta foi salva",
              "a lista de contas",
            )
          : mensagemDeErroFinanceiro(erro),
      );
    } finally {
      trava.current = false;
      aoMudarEnviando?.(false);
      setEnviando(false);
    }
  }

  return (
    <RascunhosBufferizados.Provider value={registroDeRascunhos}>
      <FolhaFinanceira
        titulo={conta ? "Editar conta" : "Nova conta"}
        icone={Landmark}
        matiz="#7AA2FF"
        descricao="Onde o dinheiro da loja mora: gaveta, banco, Mercado Pago, cofre."
        aoFechar={aoFechar}
        fecharBloqueado={enviando}
        rodape={
          <Rodape
            erro={erroDoServidor}
            enviando={enviando}
            bloqueado={semResposta}
            aoSalvar={() => void salvar()}
          />
        }
      >
        <div className="flex flex-col gap-4">
          {sistema ? (
            <AvisoDeSistema texto="Conta do sistema: as vendas caem nela sozinhas, então o tipo é fixo e ela não pode ser desativada. O nome e o saldo inicial você ajusta." />
          ) : null}
          <Campo id="fin-conta-nome" rotulo="Nome" erro={erros.nome}>
            <LocalBufferedInput
              id="fin-conta-nome"
              aria-invalid={erros.nome ? true : undefined}
              aria-describedby={erros.nome ? "fin-conta-nome-erro" : undefined}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                e.preventDefault();
                // O buffer acaba de ser descarregado, mas o estado ainda pode
                // ser o anterior neste evento: use o nome que está no campo.
                void salvar(e.currentTarget.value);
              }}
              disabled={enviando}
              value={form.nome}
              maxLength={60}
              placeholder="Ex.: Banco do Brasil"
              onFlush={(nome) => atualizar({ nome })}
              className={CLASSE_CAMPO}
            />
          </Campo>
          <CampoDeEscolha<TipoDeConta>
            id="fin-conta-tipo"
            rotulo="Tipo"
            valor={form.tipo}
            desabilitado={sistema || enviando}
            aoMudar={(tipo) => atualizar({ tipo })}
            opcoes={TIPOS_DE_CONTA.map((tipo) => ({
              valor: tipo,
              rotulo: rotuloDoTipoDeConta(tipo),
            }))}
          />
          <div className="grid grid-cols-1 gap-5">
            <Campo
              id="fin-conta-saldo"
              rotulo="Saldo inicial (R$)"
              erro={erros.saldoInicial}
            >
              <LocalBufferedInput
                id="fin-conta-saldo"
                disabled={enviando}
                value={form.saldoInicial}
                mask="currency"
                permiteNegativo
                inputMode="text"
                placeholder="0,00"
                onFlush={(saldoInicial) => atualizar({ saldoInicial })}
                className={`${CLASSE_CAMPO} min-h-16 text-2xl font-bold tabular-nums`}
              />
            </Campo>
            <Campo
              id="fin-conta-data"
              rotulo="Na data"
              erro={erros.saldoInicialEm}
            >
              <input
                id="fin-conta-data"
                disabled={enviando}
                type="date"
                max={hoje}
                value={form.saldoInicialEm}
                onChange={(e) => atualizar({ saldoInicialEm: e.target.value })}
                className={CLASSE_CAMPO}
              />
            </Campo>
          </div>
          <p className="-mt-2 text-xs text-zinc-400">
            Quanto a conta tinha no começo desse dia, antes dos lançamentos
            dele. Tudo o que entrou e saiu desse dia até hoje — vendas e
            lançamentos já pagos ou recebidos — entra no saldo de hoje.
          </p>
          <LinhaDoInterruptor
            id="fin-conta-ativa"
            rotulo="Conta ativa"
            detalhe="Desativada, some das escolhas de novos lançamentos e o saldo dela sai do Saldo total."
            ligado={form.ativa}
            desabilitado={sistema || enviando}
            aoMudar={(ativa) => atualizar({ ativa })}
          />
        </div>
      </FolhaFinanceira>
    </RascunhosBufferizados.Provider>
  );
}

/** Criar ou editar uma categoria (a linha da DRE onde o valor cai). */
export function CategoriaFolha({
  categoria,
  aoFechar,
  aoSalvar,
  aoSemResposta,
  aoMudarEnviando,
  aoMudarSujo,
}: {
  readonly categoria: CategoriaFinanceira | null;
  readonly aoFechar: () => void;
  readonly aoSalvar: (mensagem: string) => void;
  /** A gravação ficou sem resposta (prazo ou rede): a tela relê a lista ao fechar a folha. */
  readonly aoSemResposta?: () => void;
  /** Avisa a view que há gravação no ar: enquanto dura, a folha não fecha. */
  readonly aoMudarEnviando?: (enviando: boolean) => void;
  readonly aoMudarSujo: (sujo: boolean) => void;
}) {
  const confirmarVisualmente = useConfirmacaoFinanceira();
  const [inicial] = useState<FormularioDaCategoria>(() => ({
    ...(categoria ? { id: categoria.id } : {}),
    nome: categoria?.nome ?? "",
    natureza: categoria?.natureza ?? "despesa",
    grupoDre: categoria?.grupoDre ?? "despesa_fixa",
    ativa: categoria?.ativa ?? true,
  }));
  const [form, setForm] = useState(inicial);
  const formRef = useRef(inicial);
  const { registro: registroDeRascunhos, descarregarRascunhos } =
    useRascunhosBufferizados({ propagarAoPai: true });
  const [tentou, setTentou] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erroDoServidor, setErroDoServidor] = useState<string | null>(null);
  const trava = useRef(false);
  // Cadastro NOVO sem resposta no prazo pode ter sido criado: repetir criaria
  // outro. O Salvar fica parado até a lojista fechar e conferir a lista.
  const [semResposta, setSemResposta] = useState(false);
  const sistema = categoria?.sistema ?? false;
  // Só estas duas o banco deixa mudar apenas o nome; as outras `sistema` ainda trocam a linha.
  const somenteNome =
    categoria !== null && CATEGORIAS_SO_NOME.has(categoria.id);
  // Trocar Receita↔Despesa de categoria que já tem lançamentos os tira do
  // resultado: a natureza só é livre na criação.
  const naturezaTravada = categoria !== null;

  const sujo = JSON.stringify(form) !== JSON.stringify(inicial);
  useLayoutEffect(() => {
    aoMudarSujo(sujo);
  }, [sujo, aoMudarSujo]);

  const validacao = useMemo(
    () => validarCategoria(form, somenteNome),
    [form, somenteNome],
  );
  const erros = tentou && !validacao.ok ? validacao.erros : {};
  const grupos = gruposDaNatureza(form.natureza);

  const atualizar = (parcial: Partial<FormularioDaCategoria>) => {
    const proximo = { ...formRef.current, ...parcial };
    formRef.current = proximo;
    setForm(proximo);
    if (!semResposta) setErroDoServidor(null);
  };

  function mudarNatureza(natureza: NaturezaDaCategoria) {
    const permitidos = gruposDaNatureza(natureza);
    atualizar({
      natureza,
      grupoDre: permitidos.includes(formRef.current.grupoDre)
        ? formRef.current.grupoDre
        : (permitidos.at(0) ?? "fora_dre"),
    });
  }

  async function salvar(nome?: string) {
    if (trava.current || semResposta) return;
    descarregarRascunhos();
    setTentou(true);
    const atual = formRef.current;
    const resultado = validarCategoria(
      nome === undefined ? atual : { ...atual, nome },
      somenteNome,
    );
    if (!resultado.ok) {
      const { erros: faltando } = resultado;
      const ids: string[] = [];
      if (faltando.nome) ids.push("fin-categoria-nome");
      if (!focarPrimeiroCampoComErro(ids) && faltando.grupoDre) {
        const radio = document.querySelector<HTMLInputElement>(
          'input[name="fin-categoria-grupo"]:not(:disabled)',
        );
        radio?.scrollIntoView?.({ block: "center" });
        radio?.focus?.();
      }
      return;
    }
    trava.current = true;
    aoMudarEnviando?.(true);
    setEnviando(true);
    try {
      await salvarCategoria(resultado.payload);
      confirmarVisualmente({
        titulo: categoria ? "Categoria atualizada." : "Categoria criada.",
        descricao: resultado.payload.nome,
        linhas: [
          {
            rotulo: "Natureza",
            texto:
              (resultado.payload.natureza ?? atual.natureza) === "receita"
                ? "Receita"
                : "Despesa",
          },
          {
            rotulo: "Linha do resultado",
            texto: rotuloDoGrupoDre(
              resultado.payload.grupo_dre ?? atual.grupoDre,
            ),
          },
          {
            rotulo: "Categoria ativa",
            texto: (resultado.payload.ativa ?? atual.ativa) ? "Sim" : "Não",
          },
        ],
      });
      aoSalvar(categoria ? "Categoria atualizada." : "Categoria criada.");
    } catch (erro) {
      // Mesma regra da conta: categoria NOVA com a resposta perdida pode ter
      // sido criada; editar (com id) repete sem risco.
      const redeCaiu = !categoria && ehFalhaDeRedeSemCodigo(erro);
      if (erro instanceof ErroDePrazoFinanceiro || redeCaiu) {
        aoSemResposta?.();
        if (!categoria) setSemResposta(true);
      }
      setErroDoServidor(
        redeCaiu
          ? fraseDeGravacaoSemConfirmacao(
              "a categoria foi salva",
              "a lista de categorias",
            )
          : mensagemDeErroFinanceiro(erro),
      );
    } finally {
      trava.current = false;
      aoMudarEnviando?.(false);
      setEnviando(false);
    }
  }

  return (
    <RascunhosBufferizados.Provider value={registroDeRascunhos}>
      <FolhaFinanceira
        titulo={categoria ? "Editar categoria" : "Nova categoria"}
        icone={Tags}
        matiz="#BA9AFF"
        descricao="A categoria diz em que linha do resultado o valor aparece."
        aoFechar={aoFechar}
        fecharBloqueado={enviando}
        rodape={
          <Rodape
            erro={erroDoServidor}
            enviando={enviando}
            bloqueado={semResposta}
            aoSalvar={() => void salvar()}
          />
        }
      >
        <div className="flex flex-col gap-4">
          {sistema ? (
            <AvisoDeSistema texto="Categoria do sistema: a natureza é fixa e ela não pode ser desativada — o app usa esta categoria sozinho." />
          ) : null}
          <Campo id="fin-categoria-nome" rotulo="Nome" erro={erros.nome}>
            <LocalBufferedInput
              id="fin-categoria-nome"
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                e.preventDefault();
                // O buffer acaba de ser descarregado, mas o estado ainda pode
                // ser o anterior neste evento: use o nome que está no campo.
                void salvar(e.currentTarget.value);
              }}
              disabled={enviando}
              value={form.nome}
              maxLength={60}
              placeholder="Ex.: Energia elétrica"
              onFlush={(nome) => atualizar({ nome })}
              className={CLASSE_CAMPO}
            />
          </Campo>
          <div className="flex flex-col gap-1.5">
            <span className={CLASSE_ROTULO}>Natureza</span>
            <Segmentado<NaturezaDaCategoria>
              rotulo="Natureza"
              valor={form.natureza}
              aoMudar={mudarNatureza}
              opcoes={[
                {
                  valor: "despesa",
                  rotulo: "Despesa",
                  desabilitada: naturezaTravada || enviando,
                },
                {
                  valor: "receita",
                  rotulo: "Receita",
                  desabilitada: naturezaTravada || enviando,
                },
              ]}
            />
            {naturezaTravada && !sistema ? (
              <p className="text-xs leading-relaxed text-zinc-400">
                Para mudar, crie uma categoria nova e desative esta.
              </p>
            ) : null}
          </div>
          <fieldset className="flex flex-col gap-2">
            <legend className={`${CLASSE_ROTULO} mb-1.5`}>
              Linha do resultado
            </legend>
            {grupos.map((grupo) => {
              const escolhido = form.grupoDre === grupo;
              return (
                <label
                  key={grupo}
                  className={cn(
                    "flex min-h-11 cursor-pointer items-start gap-3 rounded-2xl border p-3 transition-colors",
                    escolhido
                      ? "border-solid border-foreground bg-admin-hover"
                      : "border-admin-border bg-admin-raised hover:bg-white/5",
                  )}
                >
                  <input
                    type="radio"
                    disabled={somenteNome || enviando}
                    name="fin-categoria-grupo"
                    value={grupo}
                    checked={escolhido}
                    onChange={() => atualizar({ grupoDre: grupo })}
                    className="peer sr-only"
                  />
                  <span className="rounded-xl peer-focus-visible:ring-2 peer-focus-visible:ring-sky-300">
                    <SeloFinanceiro
                      icone={escolhido ? Check : Tags}
                      matiz={
                        grupo === "financeiro"
                          ? "#BA9AFF"
                          : grupo === "despesa_fixa"
                            ? "#FF9F5A"
                            : grupo === "deducao"
                              ? "#FF8BB2"
                              : "#2DD4BF"
                      }
                    />
                  </span>
                  <span className="min-w-0 text-sm font-bold text-white">
                    {rotuloDoGrupoDre(grupo)}
                    <span className="block text-xs font-normal text-zinc-400">
                      {ajudaDoGrupoDre(grupo)}
                    </span>
                  </span>
                </label>
              );
            })}
            {erros.grupoDre ? (
              <p role="alert" className="text-xs font-bold text-red-400">
                {erros.grupoDre}
              </p>
            ) : null}
          </fieldset>
          <LinhaDoInterruptor
            id="fin-categoria-ativa"
            rotulo="Categoria ativa"
            detalhe="Desativada, some das escolhas de novos lançamentos."
            ligado={form.ativa}
            desabilitado={sistema || enviando}
            aoMudar={(ativa) => atualizar({ ativa })}
          />
        </div>
      </FolhaFinanceira>
    </RascunhosBufferizados.Provider>
  );
}
