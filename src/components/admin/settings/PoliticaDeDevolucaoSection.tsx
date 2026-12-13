import {
  AlertTriangle,
  Banknote,
  Check,
  Clock,
  FileText,
  Loader2,
  MapPin,
  RotateCcw,
  Save,
  Tag,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import { CARTAO_AJUSTES, IconeDeAjustes } from "./visual-ajustes";

import {
  LocalBufferedInput,
  LocalBufferedTextarea,
} from "@/components/admin/LocalBufferedInput";
import { RascunhosBufferizados } from "@/components/admin/rascunhos-bufferizados";
import { AcaoDaBarra } from "@/components/layouts/AcaoDaBarra";
import { Switch } from "@/components/ui/switch";
import { useStore } from "@/contexts/StoreContext";
import { useAoMudarCategoria } from "@/hooks/useAoMudarCategoria";
import { useAuth } from "@/hooks/useAuth";
import { useCategories } from "@/hooks/useCategories";
import { useRascunhoDeTexto } from "@/hooks/useRascunhoDeTexto";
import {
  COLUNAS_DA_POLITICA,
  METODOS_LOCAIS,
  METODOS_NACIONAIS,
  MINIMO_ARREPENDIMENTO_DIAS,
  MINIMO_VICIO_DIAS,
  explicacaoMetodoNaLoja,
  lerPolitica,
  mensagemDoErro,
  rotuloMetodoNaLoja,
} from "@/lib/devolucao";
import { trocarNomeNaLista } from "@/lib/gestao-de-categorias";
import {
  AVISO_DA_POLITICA_MUDOU,
  ehListaQueMudou,
  reaplicarEscolha,
} from "@/lib/listas-mudaram-em-outro-aparelho";
import {
  PRAZO_DAS_ACOES_DO_PEDIDO_MS,
  PRAZO_DA_CONSULTA_DO_PAINEL_MS,
  aguardarComPrazo,
  ehConsultaSemResposta,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { supabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";
import type { Json } from "@/types/database.types";
import type { MetodoDevolucao, PoliticaDevolucao } from "@/types/devolucao";
import { haptic } from "@/utils/haptic";

// Rede "pendurada" conecta e não responde: sem prazo, o formulário ficava
// travado em "salvando" para sempre. O prazo encerra só a ESPERA da tela (a
// gravação pode ter chegado ao servidor), por isso o aviso não diz que falhou.
// Salvar de novo é seguro: a RPC só regrava a linha única da política (UPDATE
// do id 1), então repetir o mesmo pedido deixa o mesmo resultado.
const SEM_RESPOSTA_AO_SALVAR =
  "Sem resposta da rede. Não dá para saber se a política foi salva. O que você digitou continua na tela: toque em Salvar política de novo e espere o aviso de que foi salva.";

const AVISO_ENDERECO_PENDENTE =
  "Informe o endereço de devolução ou marque 'Mesmo endereço da loja'.";

/** O formulário: prazos em texto (o campo pode ficar vazio enquanto digita). */
interface FormDaPolitica {
  prazo_arrependimento_dias: string;
  prazo_troca_dias: string;
  prazo_vicio_dias: string;
  aceita_troca: boolean;
  aceita_vale: boolean;
  exige_fotos_vicio: boolean;
  metodos_locais: MetodoDevolucao[];
  metodos_nacionais: MetodoDevolucao[];
  reembolso_momento: PoliticaDevolucao["reembolso_momento"];
  frete_troca_pago_por: PoliticaDevolucao["frete_troca_pago_por"];
  categorias_sem_troca: string[];
  texto_politica: string;
  endereco_devolucao: string;
}

/** Os padrões da migration — usados só se a linha id=1 não existir. */
const PADRAO: PoliticaDevolucao = {
  prazo_arrependimento_dias: 7,
  prazo_troca_dias: 30,
  prazo_vicio_dias: 90,
  aceita_troca: true,
  aceita_vale: true,
  exige_fotos_vicio: true,
  metodos_locais: ["entrega_na_loja", "coleta"],
  metodos_nacionais: ["etiqueta_reversa", "envio_proprio"],
  reembolso_momento: "ao_receber",
  frete_troca_pago_por: "cliente",
  categorias_sem_troca: [],
  texto_politica: null,
  endereco_devolucao: null,
  updated_at: null,
};

function formDe(p: PoliticaDevolucao): FormDaPolitica {
  return {
    prazo_arrependimento_dias: String(p.prazo_arrependimento_dias),
    prazo_troca_dias: String(p.prazo_troca_dias),
    prazo_vicio_dias: String(p.prazo_vicio_dias),
    aceita_troca: p.aceita_troca,
    aceita_vale: p.aceita_vale,
    exige_fotos_vicio: p.exige_fotos_vicio,
    metodos_locais: [...p.metodos_locais],
    metodos_nacionais: [...p.metodos_nacionais],
    reembolso_momento: p.reembolso_momento,
    frete_troca_pago_por: p.frete_troca_pago_por,
    categorias_sem_troca: [...p.categorias_sem_troca],
    texto_politica: p.texto_politica ?? "",
    endereco_devolucao: p.endereco_devolucao ?? "",
  };
}

// Caça 27/11 (20261643000000): as listas que vão INTEIRAS no pedido. Junto de
// cada uma vai a lista que a tela VIU (`p.vistos`): a RPC recusa (LST01), sem
// gravar nada, quando o banco já não está assim — outro aparelho salvou no meio.
const LISTAS_DA_POLITICA = [
  "metodos_locais",
  "metodos_nacionais",
  "categorias_sem_troca",
] as const;

const mesmaCategoria = (a: string, b: string) =>
  a.toLowerCase() === b.toLowerCase();

// Compara só o que este salvamento pediu. A resposta pode trazer campos que
// outro aparelho mudou, mas que não foram gravados por este formulário.
function perdeuVantagem(
  antes: PoliticaDevolucao,
  depois: PoliticaDevolucao,
  mexido: (chave: string) => boolean,
): boolean {
  return (
    (mexido("prazo_troca_dias") &&
      depois.prazo_troca_dias < antes.prazo_troca_dias) ||
    (mexido("prazo_arrependimento_dias") &&
      depois.prazo_arrependimento_dias < antes.prazo_arrependimento_dias) ||
    (mexido("prazo_vicio_dias") &&
      depois.prazo_vicio_dias < antes.prazo_vicio_dias) ||
    (mexido("aceita_troca") && antes.aceita_troca && !depois.aceita_troca) ||
    (mexido("frete_troca_pago_por") &&
      antes.frete_troca_pago_por === "loja" &&
      depois.frete_troca_pago_por === "cliente") ||
    (mexido("categorias_sem_troca") &&
      depois.categorias_sem_troca.some(
        (categoria) =>
          !antes.categorias_sem_troca.some((c) => mesmaCategoria(c, categoria)),
      ))
  );
}

/**
 * O formulário que a lojista editou (`escolhido`, a partir de `visto`)
 * reaplicado por cima da política que o banco acabou de devolver
 * (`servidor`): campo que ela não mexeu segue o banco; campo que ela mexeu
 * fica com o valor dela; lista que ela mexeu recebe só o que ela acrescentou e
 * tirou (merge de três vias, `reaplicarEscolha`). Sem nada mexido, devolve o
 * do banco.
 */
export function reaplicarNaPolitica(
  visto: FormDaPolitica,
  escolhido: FormDaPolitica,
  servidor: FormDaPolitica,
): FormDaPolitica {
  const vistos = new Map(Object.entries(visto));
  const escolhidos = new Map(Object.entries(escolhido));
  const entradas = Object.entries(servidor).map(([chave, doServidor]) => {
    const v: unknown = vistos.get(chave);
    const e: unknown = escolhidos.get(chave);
    if (JSON.stringify(v) === JSON.stringify(e)) return [chave, doServidor];
    if (chave === "metodos_locais" || chave === "metodos_nacionais") {
      return [
        chave,
        reaplicarEscolha(
          v as MetodoDevolucao[],
          e as MetodoDevolucao[],
          doServidor as MetodoDevolucao[],
          {
            ordem:
              chave === "metodos_locais" ? METODOS_LOCAIS : METODOS_NACIONAIS,
          },
        ),
      ];
    }
    if (chave === "categorias_sem_troca") {
      return [
        chave,
        reaplicarEscolha(v as string[], e as string[], doServidor as string[], {
          mesmo: mesmaCategoria,
        }),
      ];
    }
    return [chave, e];
  });
  return Object.fromEntries(entradas) as unknown as FormDaPolitica;
}

const inteiro = (v: string) =>
  /^\d+$/.test(v.trim()) ? Number(v) : Number.NaN;

/** Mínimos legais explicados — o CHECK do banco recusa abaixo deles. */
export function erroDoArrependimento(v: string): string | null {
  const n = inteiro(v);
  if (!Number.isInteger(n)) return "Informe o número de dias.";
  if (n < MINIMO_ARREPENDIMENTO_DIAS) {
    return "Mínimo de 7 dias: é o direito de arrependimento que a lei garante em compras fora da loja física.";
  }
  if (n > 90) return "No máximo 90 dias.";
  return null;
}

export function erroDaTroca(v: string): string | null {
  const n = inteiro(v);
  if (!Number.isInteger(n)) return "Informe o número de dias.";
  if (n > 365) return "No máximo 365 dias.";
  return null;
}

export function erroDoVicio(v: string, arrependimento?: string): string | null {
  const n = inteiro(v);
  if (!Number.isInteger(n)) return "Informe o número de dias.";
  if (n < MINIMO_VICIO_DIAS) {
    return "Mínimo de 30 dias: é o prazo da lei para reclamar de defeito em produto não durável (o durável tem 90).";
  }
  if (n > 365) return "No máximo 365 dias.";
  // Com defeito menor que arrependimento, num dia entre os dois a cliente com
  // produto quebrado só conseguiria pedir como arrependimento. Só compara
  // quando o arrependimento é um número válido (senão o erro é dele).
  const arrep =
    arrependimento !== undefined &&
    erroDoArrependimento(arrependimento) === null
      ? inteiro(arrependimento)
      : Number.NaN;
  if (n < arrep) {
    return `O prazo de defeito não pode ser menor que o de arrependimento (${arrep} dias).`;
  }
  return null;
}

const CAMPO =
  "h-11 w-full rounded-xl border border-admin-border bg-zinc-950 px-3 text-sm text-white placeholder:text-zinc-600 focus:border-violet-300 focus:outline-none";
const ROTULO = "mb-2 block text-sm font-bold leading-snug text-zinc-200";
const CAIXA = `${CARTAO_AJUSTES} space-y-4`;

/**
 * Política de trocas e devoluções da loja (P3 do AGENTS.md: cada lojista
 * configura a sua). Grava pela RPC `salvar_politica_de_devolucao`; os
 * mínimos da lei (arrependimento ≥ 7, vício ≥ 30) são CHECK no banco e o
 * formulário explica antes de gastar a chamada.
 */
export function PoliticaDeDevolucaoSection({
  ativa = true,
  isOffline = false,
  onDirtyMudou,
}: Readonly<{
  ativa?: boolean;
  isOffline?: boolean;
  onDirtyMudou?: (sujo: boolean) => void;
}>) {
  const { categories } = useCategories();
  const { config } = useStore();
  const usuarioId = useAuth().user?.id;
  const [salva, setSalva] = useState<PoliticaDevolucao | null>(null);
  const [form, setForm] = useState<FormDaPolitica | null>(null);
  const [erroDeLeitura, setErroDeLeitura] = useState(false);
  const [recarregando, setRecarregando] = useState(false);
  const [edicaoAguardandoReleitura, setEdicaoAguardandoReleitura] =
    useState(false);
  const [salvando, setSalvando] = useState(false);
  const salvandoRef = useRef(false);
  const leituraGeracaoRef = useRef(0);
  // "Mesmo endereço da loja": só apresentação. Marcada = `endereco_devolucao`
  // vazio, que já era "usa o endereço da loja". A entrega na loja exige endereço.
  const [mesmoEndereco, setMesmoEndereco] = useState(true);
  const avisoEnderecoId = useId();
  // O endereço que estava no campo quando a caixa foi marcada: desmarcar de
  // novo o devolve, em vez de apagar o que a loja tinha digitado.
  const enderecoAntesDaCaixaRef = useRef("");
  const ativoRef = useRef(true);
  const camposPendentesRef = useRef(new Set<string>());
  const [temRascunhoPendente, setTemRascunhoPendente] = useState(false);
  const informarRascunho = useCallback((campo: string, pendente: boolean) => {
    const campos = camposPendentesRef.current;
    const havia = campos.size > 0;
    if (pendente) campos.add(campo);
    else campos.delete(campo);
    const agora = campos.size > 0;
    if (havia !== agora) setTemRascunhoPendente(agora);
  }, []);

  const aplicar = useCallback((p: PoliticaDevolucao) => {
    const novo = formDe(p);
    camposPendentesRef.current.clear();
    setTemRascunhoPendente(false);
    setSalva(p);
    setForm(novo);
    setMesmoEndereco(novo.endereco_devolucao === "");
    enderecoAntesDaCaixaRef.current = novo.endereco_devolucao;
  }, []);

  // O que a tela mostra agora (último render): a releitura no meio da edição
  // precisa do lido e do digitado para reaplicar a edição por cima do banco.
  const salvaRef = useRef<PoliticaDevolucao | null>(null);
  const formRef = useRef<FormDaPolitica | null>(null);
  useEffect(() => {
    salvaRef.current = salva;
    formRef.current = form;
  });

  // Caça 27/11: a releitura depois da recusa LST01 (outro aparelho mudou uma
  // lista; nada gravou) NÃO joga fora o que a lojista digitou — reaplica por
  // cima da política nova (`reaplicarNaPolitica`). As outras releituras
  // (abrir a tela, "Tentar de novo", resposta estranha depois de gravar)
  // mostram o banco como está, como antes.
  // Liga só no caminho da recusa LST01; `carregar` só o consome (e desliga)
  // quando a releitura realmente consegue trazer a política nova — se a rede
  // cair no meio, "Tentar de novo" continua reaplicando a edição dela.
  const reaplicarNaLeituraRef = useRef(false);
  const aplicarSemPerderAEdicao = useCallback(
    (reaplicarAEdicao: boolean, p: PoliticaDevolucao) => {
      const lidaAntes = salvaRef.current;
      const editado = formRef.current;
      if (!reaplicarAEdicao || !lidaAntes || !editado) {
        aplicar(p);
        return;
      }
      const visto = formDe(lidaAntes);
      const novo = reaplicarNaPolitica(visto, editado, formDe(p));
      setSalva(p);
      setForm(novo);
      if (visto.endereco_devolucao === editado.endereco_devolucao) {
        setMesmoEndereco(novo.endereco_devolucao === "");
        enderecoAntesDaCaixaRef.current = novo.endereco_devolucao;
      }
    },
    [aplicar],
  );

  // Renomeações de categoria que a lojista fez ENQUANTO a política estava sendo
  // lida: a leitura pode ter saído do banco antes da troca e chegar depois dela.
  // `null` = nenhuma leitura em andamento.
  const renomeadasNaLeituraRef = useRef<
    { readonly de: string; readonly para: string }[] | null
  >(null);

  const carregar = useCallback(async (): Promise<boolean> => {
    const minhaGeracao = ++leituraGeracaoRef.current;
    setErroDeLeitura(false);
    setRecarregando(true);
    renomeadasNaLeituraRef.current = [];
    try {
      // Rede que conecta e não responde: sem prazo a tela ficava em "Carregando
      // política…" para sempre, sem o "Tentar de novo". Estourou: cai no `catch`
      // abaixo, que mostra o erro com o botão. Só encerra a ESPERA da tela: a
      // leitura abandonada que chegar tarde é descartada pelo próprio prazo e
      // pela geração, então não sobrescreve a tela de uma nova tentativa.
      const { data, error } = await aguardarComPrazo(
        Promise.resolve(
          supabase
            .from("politica_devolucao")
            .select(COLUNAS_DA_POLITICA)
            .eq("id", 1)
            .maybeSingle(),
        ),
        PRAZO_DA_CONSULTA_DO_PAINEL_MS,
        () => erroDeConsultaSemResposta(),
      );
      if (!ativoRef.current || minhaGeracao !== leituraGeracaoRef.current) {
        return false;
      }
      const durante = renomeadasNaLeituraRef.current ?? [];
      renomeadasNaLeituraRef.current = null;
      if (error) {
        setErroDeLeitura(true);
        setRecarregando(false);
        return false;
      }
      const lida = data ? lerPolitica(data) : PADRAO;
      if (!lida) {
        setErroDeLeitura(true);
        setRecarregando(false);
        return false;
      }
      const reaplicarAEdicao = reaplicarNaLeituraRef.current;
      reaplicarNaLeituraRef.current = false;
      setEdicaoAguardandoReleitura(false);
      aplicarSemPerderAEdicao(reaplicarAEdicao, {
        ...lida,
        categorias_sem_troca: durante.reduce(
          (lista, { de, para }) => trocarNomeNaLista(lista, de, para),
          lida.categorias_sem_troca,
        ),
      });
      setRecarregando(false);
      return true;
    } catch {
      if (minhaGeracao === leituraGeracaoRef.current) {
        renomeadasNaLeituraRef.current = null;
        if (ativoRef.current) {
          setErroDeLeitura(true);
          setRecarregando(false);
        }
      }
      return false;
    }
  }, [aplicarSemPerderAEdicao]);

  // A lojista renomeou uma categoria em "Gerenciar categorias" (a aba Ajustes
  // fica montada por baixo): o banco já trocou o nome também na lista "sem
  // troca por gosto". Esta tela guarda uma cópia dessa lista; se a cópia ficasse
  // com o nome velho, o próximo "Salvar" regravaria a lista antiga e os
  // produtos da categoria voltariam a aceitar troca por gosto, sem aviso.
  useAoMudarCategoria((mudanca) => {
    if (mudanca.tipo !== "renomeada") return;
    const { de, para } = mudanca;
    renomeadasNaLeituraRef.current?.push({ de, para });
    setSalva((antes) => {
      if (!antes) return antes;
      const lista = trocarNomeNaLista(antes.categorias_sem_troca, de, para);
      return lista === antes.categorias_sem_troca
        ? antes
        : { ...antes, categorias_sem_troca: lista };
    });
    setForm((antes) => {
      if (!antes) return antes;
      const lista = trocarNomeNaLista(antes.categorias_sem_troca, de, para);
      return lista === antes.categorias_sem_troca
        ? antes
        : { ...antes, categorias_sem_troca: lista };
    });
  });

  useEffect(() => {
    ativoRef.current = true;
    void carregar();
    return () => {
      ativoRef.current = false;
    };
  }, [carregar]);

  const sujo =
    !!form && !!salva && JSON.stringify(form) !== JSON.stringify(formDe(salva));
  const temPendencia = sujo || temRascunhoPendente || salvando;
  const onDirtyMudouRef = useRef(onDirtyMudou);
  onDirtyMudouRef.current = onDirtyMudou;

  useLayoutEffect(() => {
    onDirtyMudou?.(temPendencia);
  }, [temPendencia, onDirtyMudou]);
  useLayoutEffect(
    () => () => {
      onDirtyMudouRef.current?.(false);
    },
    [],
  );

  const mudar = useCallback(
    <K extends keyof FormDaPolitica>(chave: K, valor: FormDaPolitica[K]) => {
      setForm((antes) => (antes ? { ...antes, [chave]: valor } : antes));
    },
    [],
  );

  // O texto da política é longo: se o celular descarta a aba no meio, o
  // rascunho guardado ao ocultar a aba volta como oferta ao reabrir.
  const { apagarRascunho: apagarRascunhoDoTexto } = useRascunhoDeTexto({
    nome: "politica-de-devolucao",
    userId: usuarioId,
    texto: form?.texto_politica ?? "",
    salvo: salva?.texto_politica ?? "",
    pronto: form !== null && salva !== null,
    ativo: ativa,
    aoRestaurar: (texto) => mudar("texto_politica", texto),
  });

  // O defeito depende do arrependimento: a função muda junto com ele, e o
  // campo de defeito (que só valida o próprio texto) revalida sozinho.
  const arrependimentoDoForm = form?.prazo_arrependimento_dias;
  const validarVicio = useCallback(
    (v: string) => erroDoVicio(v, arrependimentoDoForm),
    [arrependimentoDoForm],
  );

  if (erroDeLeitura) {
    return (
      <div className="space-y-3">
        <p className="text-xs font-bold text-red-300">
          Não consegui carregar a política de devolução.
        </p>
        {edicaoAguardandoReleitura && (
          <p className="text-xs text-zinc-300">
            O que você mudou continua guardado e voltará assim que carregar.
          </p>
        )}
        <button
          type="button"
          onClick={() => {
            const recuperandoConflito = reaplicarNaLeituraRef.current;
            void carregar().then((releu) => {
              if (recuperandoConflito && releu && ativoRef.current) {
                toast.error(AVISO_DA_POLITICA_MUDOU);
              }
            });
          }}
          className="min-h-11 rounded-xl border border-solid border-admin-border bg-white/5 px-4 text-[11px] font-bold text-zinc-200"
        >
          Tentar de novo
        </button>
      </div>
    );
  }

  if (!form || (recarregando && !salvando)) {
    return (
      <p className="flex items-center gap-2 text-xs text-zinc-400">
        <Loader2 className="size-4 animate-spin" />
        Carregando política…
      </p>
    );
  }

  const erros = {
    arrependimento: erroDoArrependimento(form.prazo_arrependimento_dias),
    troca: erroDaTroca(form.prazo_troca_dias),
    vicio: erroDoVicio(form.prazo_vicio_dias, form.prazo_arrependimento_dias),
  };
  const temErro = Object.values(erros).some((e) => e !== null);
  const enderecoDaLoja = config.storeAddress?.trim();
  const temDevolucaoPresencial =
    form.metodos_locais.includes("entrega_na_loja");
  const enderecoEscolhido = mesmoEndereco
    ? enderecoDaLoja
    : form.endereco_devolucao.trim();
  const avisoEndereco =
    temDevolucaoPresencial && !enderecoEscolhido
      ? mesmoEndereco
        ? "Cadastre o endereço em Minha loja ou informe outro endereço de devolução."
        : AVISO_ENDERECO_PENDENTE
      : null;
  const enderecoPendente = avisoEndereco !== null;

  function alternarMetodo(
    lista: "metodos_locais" | "metodos_nacionais",
    metodo: MetodoDevolucao,
    ligado: boolean,
  ) {
    if (!form) return;
    const locais = lista === "metodos_locais";
    const atual = locais ? form.metodos_locais : form.metodos_nacionais;
    const ordem = locais ? METODOS_LOCAIS : METODOS_NACIONAIS;
    mudar(
      lista,
      ordem.filter((m) => (m === metodo ? ligado : atual.includes(m))),
    );
  }

  function alternarCategoria(nome: string) {
    if (!form) return;
    const tem = form.categorias_sem_troca.some(
      (c) => c.toLowerCase() === nome.toLowerCase(),
    );
    mudar(
      "categorias_sem_troca",
      tem
        ? form.categorias_sem_troca.filter(
            (c) => c.toLowerCase() !== nome.toLowerCase(),
          )
        : [...form.categorias_sem_troca, nome],
    );
  }

  function marcarMesmoEndereco(marcada: boolean) {
    if (!form) return;
    setMesmoEndereco(marcada);
    if (marcada) {
      enderecoAntesDaCaixaRef.current = form.endereco_devolucao;
      mudar("endereco_devolucao", "");
    } else {
      mudar("endereco_devolucao", enderecoAntesDaCaixaRef.current);
    }
  }

  async function salvar() {
    if (!form || salvando || salvandoRef.current || enderecoPendente) return;
    if (temErro) {
      toast.error("Corrija os prazos destacados antes de salvar.");
      return;
    }
    if (isOffline) {
      toast.error("Você está offline");
      return;
    }
    // Só vai no pedido o campo que a lojista MEXEU (comparado com o que esta tela
    // leu). A cópia desta tela pode estar velha: com o painel aberto em dois
    // aparelhos, regravar o que ela não tocou desfaria, em silêncio, a mudança
    // feita no outro (um prazo, uma renomeação de categoria). A RPC deixa como
    // está o campo que não vem. A resposta do salvamento traz a política do
    // banco e a tela passa a mostrá-la.
    const anteriores = salva ?? PADRAO;
    const atuais = new Map(Object.entries(form));
    const lidos = new Map(Object.entries(formDe(anteriores)));
    const mexido = (chave: string) =>
      JSON.stringify(atuais.get(chave)) !== JSON.stringify(lidos.get(chave));
    const pedido: Record<string, Json> = {
      prazo_arrependimento_dias: Number(form.prazo_arrependimento_dias),
      prazo_troca_dias: Number(form.prazo_troca_dias),
      prazo_vicio_dias: Number(form.prazo_vicio_dias),
      aceita_troca: form.aceita_troca,
      aceita_vale: form.aceita_vale,
      exige_fotos_vicio: form.exige_fotos_vicio,
      metodos_locais: form.metodos_locais,
      metodos_nacionais: form.metodos_nacionais,
      reembolso_momento: form.reembolso_momento,
      frete_troca_pago_por: form.frete_troca_pago_por,
      categorias_sem_troca: form.categorias_sem_troca,
      texto_politica: form.texto_politica.trim(),
      endereco_devolucao: form.endereco_devolucao,
    };
    const p: Record<string, Json> = Object.fromEntries(
      Object.entries(pedido).filter(([chave]) => mexido(chave)),
    );
    // Caça 27/11 (20261643000000): lista que vai inteira leva junto a lista
    // que esta tela VIU. A RPC recusa (LST01) se outro aparelho já a mudou, em
    // vez de apagar em silêncio o que ele acabou de marcar ou desmarcar.
    const vistos = Object.fromEntries(
      LISTAS_DA_POLITICA.filter((lista) => mexido(lista)).map((lista) => [
        lista,
        lidos.get(lista) as Json,
      ]),
    );
    if (Object.keys(vistos).length > 0) p.vistos = vistos;
    salvandoRef.current = true;
    setSalvando(true);
    haptic.light();
    try {
      const { data, error } = await aguardarComPrazo(
        Promise.resolve(supabase.rpc("salvar_politica_de_devolucao", { p })),
        PRAZO_DAS_ACOES_DO_PEDIDO_MS,
        () => erroDeConsultaSemResposta(),
      );
      if (ehListaQueMudou(error)) {
        // Nada gravou. Relê e reaplica a edição dela por cima da política
        // nova: o que ela mudou continua na tela, para revisar e salvar. Se a
        // releitura falhar na rede fraca, a intenção de reaplicar continua
        // guardada para o "Tentar de novo".
        haptic.error();
        reaplicarNaLeituraRef.current = true;
        setEdicaoAguardandoReleitura(true);
        const releu = await carregar();
        if (!ativoRef.current) return;
        toast.error(
          releu
            ? AVISO_DA_POLITICA_MUDOU
            : "A política de trocas foi mudada em outro aparelho, mas não consegui buscar a versão nova agora. Toque em Tentar de novo — o que você mudou continua guardado.",
        );
        return;
      }
      if (error) {
        toast.error(
          error.code === "57014"
            ? "O servidor demorou para salvar a política de trocas e devoluções. O que você digitou continua na tela. Toque em Salvar política para tentar de novo."
            : mensagemDoErro(error, "Não foi possível salvar a política."),
        );
        return;
      }
      const gravada = lerPolitica(data);
      if (!gravada) {
        toast.error(
          "A política foi enviada, mas a resposta veio estranha. Recarregue para conferir.",
        );
        await carregar();
        return;
      }
      aplicar(gravada);
      // O texto foi junto (e gravou): o rascunho dele não tem mais o que oferecer.
      if (mexido("texto_politica")) apagarRascunhoDoTexto();
      // O sino do painel recalcula a janela dos recebimentos por marcar.
      window.dispatchEvent(new Event("admin:recontar-avisos"));
      const piorou = perdeuVantagem(anteriores, gravada, mexido);
      const melhorou = perdeuVantagem(gravada, anteriores, mexido);
      const descricao =
        piorou && melhorou
          ? "Para pedidos já feitos, vale em cada ponto a regra mais favorável à cliente. Para novas compras, vale a nova política."
          : piorou
            ? "Pedidos já feitos continuam com a regra antiga. A nova vale para compras a partir de agora."
            : melhorou
              ? "A regra nova também vale para pedidos já feitos."
              : null;
      if (descricao) {
        toast.success("Política de trocas e devoluções salva.", {
          description: descricao,
        });
      } else {
        toast.success("Política de trocas e devoluções salva.");
      }
    } catch (e) {
      // A resposta que chegar tarde foi descartada pelo prazo: não vira aviso
      // de sucesso nem troca o que a lojista digitou.
      if (ehConsultaSemResposta(e)) {
        toast.warning(SEM_RESPOSTA_AO_SALVAR, { duration: 12_000 });
      } else {
        toast.error(mensagemDoErro(e, "Não foi possível salvar a política."));
      }
    } finally {
      salvandoRef.current = false;
      setSalvando(false);
    }
  }

  const nomesDasCategorias = Array.from(
    new Set([
      ...categories.map((c) => c.name).filter(Boolean),
      ...form.categorias_sem_troca,
    ]),
  ).sort((a, b) => a.localeCompare(b, "pt-BR", { numeric: true }));

  return (
    <RascunhosBufferizados.Provider value={informarRascunho}>
      <fieldset
        disabled={salvando}
        className="min-w-0 space-y-7 lg:max-w-3xl"
        data-testid="politica-devolucao"
      >
        <p className="text-[11px] leading-relaxed text-zinc-400">
          É isto que o cliente lê e o que o app aplica ao pedido de devolução.
          Os prazos contam da entrega; os mínimos da lei não podem ser
          reduzidos.
        </p>

        <div className={CAIXA}>
          <h4 className="flex items-center gap-3 text-base font-bold">
            <IconeDeAjustes icone={Clock} matiz="rosa" />
            Prazos (dias após a entrega)
          </h4>
          <div className="grid gap-4 [&>div>div>p]:col-span-2 [&>div>div]:contents [&>div]:grid [&>div]:grid-cols-[1fr_76px] [&>div]:items-center [&>div]:gap-3 [&>div]:border-b [&>div]:border-admin-border-strong [&>div]:pb-4">
            <div>
              <label htmlFor="politica-arrependimento" className={ROTULO}>
                Arrependimento
              </label>
              <LocalBufferedInput
                id="politica-arrependimento"
                type="number"
                inputMode="numeric"
                min={MINIMO_ARREPENDIMENTO_DIAS}
                max={90}
                value={form.prazo_arrependimento_dias}
                onFlush={(v) => mudar("prazo_arrependimento_dias", v)}
                validate={erroDoArrependimento}
                className={cn(
                  CAMPO,
                  "text-center text-xl font-bold tabular-nums",
                )}
              />
            </div>
            <div>
              <label htmlFor="politica-troca" className={ROTULO}>
                Troca por gosto
              </label>
              <LocalBufferedInput
                id="politica-troca"
                type="number"
                inputMode="numeric"
                min={0}
                max={365}
                value={form.prazo_troca_dias}
                onFlush={(v) => mudar("prazo_troca_dias", v)}
                validate={erroDaTroca}
                className={cn(
                  CAMPO,
                  "text-center text-xl font-bold tabular-nums",
                )}
              />
            </div>
            <div>
              <label htmlFor="politica-vicio" className={ROTULO}>
                Defeito
              </label>
              <LocalBufferedInput
                id="politica-vicio"
                type="number"
                inputMode="numeric"
                min={MINIMO_VICIO_DIAS}
                max={365}
                value={form.prazo_vicio_dias}
                onFlush={(v) => mudar("prazo_vicio_dias", v)}
                validate={validarVicio}
                className={cn(
                  CAMPO,
                  "text-center text-xl font-bold tabular-nums",
                )}
              />
            </div>
          </div>
          <p className="text-[11px] leading-relaxed text-zinc-500">
            Arrependimento: mínimo 7 dias pela lei (compra pela internet),
            devolvendo o que o cliente pagou pelos itens devolvidos; o frete de
            ida também volta quando o pedido volta inteiro. Defeito: mínimo 30
            dias, e nunca menos que o de arrependimento; produto durável tem 90
            pela lei. Troca por gosto é cortesia da loja — 0 dias desliga.
          </p>
        </div>

        <div className={CAIXA}>
          <h4 className="flex items-center gap-3 text-base font-bold">
            <IconeDeAjustes icone={Check} matiz="verde" />O que a loja aceita
          </h4>
          <LinhaDeInterruptor
            rotulo="Troca por tamanho ou gosto"
            ajuda="Fora do arrependimento, o cliente só pode trocar ou pedir vale."
            ligado={form.aceita_troca}
            onMudar={(v) => mudar("aceita_troca", v)}
          />
          <LinhaDeInterruptor
            rotulo="Vale-troca"
            ajuda="O app só registra a escolha. O vale você cria (um cupom, por exemplo) e passa ao cliente."
            ligado={form.aceita_vale}
            onMudar={(v) => mudar("aceita_vale", v)}
          />
          <LinhaDeInterruptor
            rotulo="Exigir fotos em caso de defeito"
            ajuda="O cliente anexa ao menos uma foto do problema."
            ligado={form.exige_fotos_vicio}
            onMudar={(v) => mudar("exige_fotos_vicio", v)}
          />
        </div>

        <div className={CAIXA}>
          <h4 className="flex items-center gap-3 text-base font-bold">
            <IconeDeAjustes icone={RotateCcw} matiz="azul" />
            Como o produto volta
          </h4>
          <p className="text-[11px] font-bold uppercase tracking-widest text-zinc-500">
            Pedidos locais (entrega da loja, retirada, balcão)
          </p>
          {METODOS_LOCAIS.map((m) => (
            <LinhaDeInterruptor
              key={m}
              rotulo={rotuloMetodoNaLoja(m)}
              ajuda={explicacaoMetodoNaLoja(m)}
              ligado={form.metodos_locais.includes(m)}
              onMudar={(v) => alternarMetodo("metodos_locais", m, v)}
            />
          ))}
          <p className="pt-1 text-[11px] font-bold uppercase tracking-widest text-zinc-500">
            Pedidos pelos Correios ou transportadora
          </p>
          {METODOS_NACIONAIS.map((m) => (
            <LinhaDeInterruptor
              key={m}
              rotulo={rotuloMetodoNaLoja(m)}
              ajuda={
                m === "etiqueta_reversa"
                  ? "Só aparece quando o pedido saiu por etiqueta do Melhor Envio."
                  : explicacaoMetodoNaLoja(m)
              }
              ligado={form.metodos_nacionais.includes(m)}
              onMudar={(v) => alternarMetodo("metodos_nacionais", m, v)}
            />
          ))}
          {(form.metodos_locais.length === 0 ||
            form.metodos_nacionais.length === 0) && (
            <p className="flex items-start gap-2 text-[11px] leading-relaxed text-orange-300">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              Com tudo desligado, o direito do cliente continua: ele ainda pode
              entregar na loja (pedido local) ou enviar por conta própria
              (Correios).
            </p>
          )}
          <div>
            <p className="flex items-center gap-3 text-sm font-bold">
              <IconeDeAjustes icone={MapPin} matiz="ciano" />
              Endereço para devolução
            </p>
            <label className="flex min-h-11 cursor-pointer items-center gap-3 text-xs font-bold text-zinc-200">
              <input
                type="checkbox"
                checked={mesmoEndereco}
                onChange={(e) => marcarMesmoEndereco(e.target.checked)}
                className="size-5 shrink-0 accent-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-admin-gold"
              />
              Mesmo endereço da loja
            </label>
            {mesmoEndereco ? (
              <p
                id={enderecoPendente ? avisoEnderecoId : undefined}
                role={enderecoPendente ? "alert" : undefined}
                className="text-[11px] leading-relaxed text-zinc-400"
              >
                {enderecoDaLoja ||
                  avisoEndereco ||
                  "A loja ainda não tem endereço. Cadastre em Minha loja."}
              </p>
            ) : (
              <>
                <LocalBufferedInput
                  id="politica-endereco"
                  aria-label="Endereço para devolução"
                  aria-invalid={enderecoPendente || undefined}
                  aria-describedby={
                    enderecoPendente ? avisoEnderecoId : undefined
                  }
                  value={form.endereco_devolucao}
                  maxLength={300}
                  placeholder="Rua, número, bairro e cidade"
                  onFlush={(v) => mudar("endereco_devolucao", v)}
                  className={CAMPO}
                />
                {enderecoPendente && (
                  <p
                    id={avisoEnderecoId}
                    role="alert"
                    className="mt-1 text-xs text-red-300"
                  >
                    {AVISO_ENDERECO_PENDENTE}
                  </p>
                )}
              </>
            )}
          </div>
        </div>

        <div className={CAIXA}>
          <h4 className="flex items-center gap-3 text-base font-bold">
            <IconeDeAjustes icone={Banknote} matiz="roxo" />
            Dinheiro e frete
          </h4>
          <p className="text-[11px] leading-relaxed text-zinc-500">
            O reembolso é feito após conferir o produto e concluir a devolução,
            conforme o meio de pagamento. Passado o prazo do meio de pagamento,
            a loja combina outra forma com o cliente.
          </p>
          <Escolha
            rotulo="Frete da troca por gosto"
            valor={form.frete_troca_pago_por}
            opcoes={[
              ["cliente", "O cliente paga"],
              ["loja", "A loja paga"],
            ]}
            onMudar={(v) => mudar("frete_troca_pago_por", v)}
          />
          <p className="text-[11px] leading-relaxed text-zinc-500">
            É o que a política avisa ao cliente. O app não cobra esse frete. Se
            você gerar o código de postagem dos Correios, ele sai do seu saldo
            no Melhor Envio. O envio do produto novo você combina com o cliente.
          </p>
          <p className="text-[11px] leading-relaxed text-zinc-500">
            No arrependimento e no defeito o frete de volta é sempre da loja (é
            lei). Se o cliente mesmo enviar, ele paga a postagem e você devolve
            esse valor por fora, em mãos ou por PIX. O app não soma esse frete
            no reembolso.
          </p>
        </div>

        <div className={CAIXA}>
          <h4 className="flex items-center gap-3 text-base font-bold">
            <IconeDeAjustes icone={Tag} matiz="laranja" />
            Categorias sem troca por gosto
          </h4>
          {nomesDasCategorias.length === 0 ? (
            <p className="text-[11px] text-zinc-500">
              Nenhuma categoria cadastrada.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {nomesDasCategorias.map((nome) => {
                const marcada = form.categorias_sem_troca.some(
                  (c) => c.toLowerCase() === nome.toLowerCase(),
                );
                return (
                  <button
                    key={nome}
                    type="button"
                    aria-pressed={marcada}
                    onClick={() => alternarCategoria(nome)}
                    className={cn(
                      "min-h-11 rounded-xl border px-3 text-[11px] font-bold transition-colors",
                      marcada
                        ? "border-solid border-foreground bg-admin-hover text-foreground"
                        : "border-admin-border text-zinc-400 hover:text-white",
                    )}
                  >
                    {nome}
                  </button>
                );
              })}
            </div>
          )}
          <p className="text-[11px] leading-relaxed text-zinc-500">
            Ex.: roupa íntima, cosméticos abertos. Defeito e arrependimento
            continuam valendo — a lei não deixa de fora.
          </p>
        </div>

        <div
          className={`${CAIXA} bg-gradient-to-br from-admin-raised to-admin-surface`}
        >
          <h4 className="flex items-center gap-3 text-base font-bold">
            <IconeDeAjustes icone={FileText} matiz="rosa" />
            Texto da política
          </h4>
          <label htmlFor="politica-texto" className={ROTULO}>
            Texto da política (o cliente lê antes de confirmar)
          </label>
          <LocalBufferedTextarea
            id="politica-texto"
            value={form.texto_politica}
            maxLength={4000}
            rows={5}
            onFlush={(v) => mudar("texto_politica", v)}
            placeholder="Ex.: Aceitamos trocas em até 30 dias, com etiqueta e sem uso."
            className="min-h-48 w-full rounded-2xl border border-admin-border-strong bg-admin-raised p-4 text-sm leading-relaxed text-white placeholder:text-zinc-400 focus:border-pink-300 focus:outline-none"
          />
          <p className="text-right text-[11px] tabular-nums text-zinc-500">
            {form.texto_politica.length}/4000
          </p>
        </div>

        <AcaoDaBarra ativa={ativa} aria-label="Ações da política de devolução">
          <div className="w-full space-y-2">
            <button
              type="button"
              onClick={() => void salvar()}
              disabled={
                !sujo || salvando || temErro || isOffline || enderecoPendente
              }
              aria-describedby={enderecoPendente ? avisoEnderecoId : undefined}
              className="admin-barra-principal ajustes-primario flex min-h-14 w-full items-center justify-center gap-2"
            >
              {salvando ? (
                <Loader2 aria-hidden="true" className="size-4 animate-spin" />
              ) : (
                <Save aria-hidden="true" className="size-4" />
              )}
              {sujo ? "Salvar política" : "Política salva"}
            </button>
            <p role="status" className="text-center text-xs text-zinc-400">
              {sujo ? "Salve antes de fechar" : "Os prazos contam da entrega"}
            </p>
            {!sujo &&
              salva?.updated_at &&
              !Number.isNaN(Date.parse(salva.updated_at)) && (
                <p className="text-center text-xs text-zinc-400">
                  Salva em{" "}
                  <time dateTime={salva.updated_at}>
                    {new Date(salva.updated_at).toLocaleString("pt-BR")}
                  </time>
                </p>
              )}
          </div>
        </AcaoDaBarra>
      </fieldset>
    </RascunhosBufferizados.Provider>
  );
}

function LinhaDeInterruptor({
  rotulo,
  ajuda,
  ligado,
  onMudar,
}: Readonly<{
  rotulo: string;
  ajuda: string;
  ligado: boolean;
  onMudar: (ligado: boolean) => void;
}>) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-3">
      <span className="min-w-0">
        <span className="block text-xs font-bold text-zinc-200">{rotulo}</span>
        <span className="block text-[11px] leading-snug text-zinc-500">
          {ajuda}
        </span>
      </span>
      <Switch
        checked={ligado}
        aria-label={rotulo}
        onCheckedChange={onMudar}
        className="h-11 w-14 data-[state=checked]:bg-emerald-500"
      />
    </div>
  );
}

function Escolha<T extends string>({
  rotulo,
  valor,
  opcoes,
  onMudar,
}: Readonly<{
  rotulo: string;
  valor: T;
  opcoes: ReadonlyArray<readonly [T, string]>;
  onMudar: (v: T) => void;
}>) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-xs font-bold text-zinc-200">
        {rotulo}
      </legend>
      <div className="grid gap-3">
        {opcoes.map(([chave, texto]) => (
          <button
            key={chave}
            type="button"
            aria-pressed={valor === chave}
            onClick={() => onMudar(chave)}
            className={cn(
              "min-h-11 rounded-lg border px-2 text-[11px] font-bold transition-colors",
              valor === chave
                ? "border-solid border-foreground bg-admin-hover text-foreground"
                : "border-admin-border text-zinc-400 hover:text-white",
            )}
          >
            {texto}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
