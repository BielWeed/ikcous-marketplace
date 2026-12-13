/**
 * Tipos de domínio da DEVOLUÇÃO/TROCA de produto entregue (plano
 * `docs/superpowers/plans/2026-09-26-painel-cartao-e-devolucoes.md`, seção
 * "Devoluções"; migration `20261175000000_a_devolucao_nasce_no_pedido.sql`).
 *
 * As tabelas e RPCs já estão em `database.types.ts`, mas lá tudo é `string`
 * e `Json`. Aqui mora o vocabulário FECHADO (os CHECKs do banco) e a forma
 * de cada `jsonb` que as RPCs devolvem — quem converte `Json` nestes tipos
 * são os leitores de `src/lib/devolucao.ts`, que recusam forma inesperada.
 */

export type StatusDevolucao =
  | "solicitada"
  | "aprovada"
  | "recusada"
  | "cancelada"
  | "em_transito"
  | "recebida"
  | "concluida"
  | "reprovada";

export type TipoDevolucao = "arrependimento" | "vicio" | "troca";

export type MotivoDevolucao =
  | "tamanho_pequeno"
  | "tamanho_grande"
  | "nao_gostei"
  | "desisti"
  | "cor_diferente"
  | "defeito"
  | "avariado_no_transporte"
  | "produto_errado"
  | "faltando_peca"
  | "diferente_do_anuncio"
  | "outro";

export type ResolucaoDevolucao = "reembolso" | "troca" | "vale";

/** Conta da qual saiu o dinheiro, independente da forma que pagou a venda. */
export type OrigemDaSaida = "gaveta" | "banco_pix" | "maquininha" | "mp_painel";

export type MetodoDevolucao =
  | "entrega_na_loja"
  | "coleta"
  | "etiqueta_reversa"
  | "envio_proprio";

export type ModalidadeDevolucao = "local" | "nacional";

export type CondicaoItemDevolvido = "nova" | "usada" | "danificada" | "ausente";

export type AtorDoEvento = "cliente" | "loja" | "sistema";

/** Linha de `politica_devolucao` (sem `updated_by`, que as RPCs removem). */
export interface PoliticaDevolucao {
  prazo_arrependimento_dias: number;
  prazo_troca_dias: number;
  prazo_vicio_dias: number;
  aceita_troca: boolean;
  aceita_vale: boolean;
  exige_fotos_vicio: boolean;
  metodos_locais: MetodoDevolucao[];
  metodos_nacionais: MetodoDevolucao[];
  reembolso_momento: "ao_receber" | "apos_inspecao";
  frete_troca_pago_por: "loja" | "cliente";
  categorias_sem_troca: string[];
  texto_politica: string | null;
  endereco_devolucao: string | null;
  updated_at: string | null;
}

/** Um item do pedido como `devolucao_elegibilidade` o descreve. */
export interface ItemElegivel {
  order_item_id: string;
  product_id: string | null;
  product_name: string | null;
  image_url: string | null;
  quantidade: number;
  ja_devolvida: number;
  /**
   * Quanto do item já voltou em DINHEIRO (devolução concluída com reembolso; 20261658000000). É a conta do frete de
   * ida: troca e vale-troca contam em `ja_devolvida`, não aqui. Ausente = banco sem a migration (cai em `ja_devolvida`).
   */
  ja_reembolsada?: number;
  disponivel: number;
  valor_unitario: number;
}

export interface JanelasDeDevolucao {
  arrependimento: boolean;
  troca: boolean;
  vicio: boolean;
}

/** Datas `YYYY-MM-DD` (fuso da loja) — `null` quando a janela não existe. */
export interface PrazosDeDevolucao {
  arrependimento_ate: string | null;
  troca_ate: string | null;
  vicio_ate: string | null;
}

export interface ElegibilidadeDevolucao {
  pode: boolean;
  motivo_bloqueio: string | null;
  entregue_em: string | null;
  dias_desde_entrega: number | null;
  modalidade: ModalidadeDevolucao;
  metodos: MetodoDevolucao[];
  prazos: PrazosDeDevolucao;
  janelas: JanelasDeDevolucao;
  itens: ItemElegivel[];
  politica: PoliticaDevolucao;
}

/** Retorno de `solicitar_devolucao`. */
export interface ResultadoSolicitacao {
  id: string;
  protocolo: string;
  tipo: TipoDevolucao;
  status: StatusDevolucao;
}

/** Retorno das RPCs que só mudam o status (`{id, status}`). */
export interface ResultadoDeStatus {
  id: string;
  status: StatusDevolucao;
}

/** Uma linha de `devolucoes_do_pedido`. */
export interface ResumoDevolucao {
  id: string;
  protocolo: string;
  status: StatusDevolucao;
  tipo: TipoDevolucao;
  resolucao_desejada: ResolucaoDevolucao;
  metodo_retorno: MetodoDevolucao;
  valor_itens: number;
  created_at: string;
  /**
   * A loja desfez um registro que ela mesma abriu (20261718000000). Não vem de
   * `devolucoes_do_pedido`: é marcado por `marcarDesfeitasPelaLoja`.
   */
  desfeita_pela_loja?: boolean;
}

export interface ItemDevolvido {
  id: string;
  order_item_id: string;
  product_id: string | null;
  variant_id: string | null;
  product_name: string | null;
  image_url: string | null;
  quantidade: number;
  valor_unitario: number;
  condicao: CondicaoItemDevolvido | null;
  reestocar: boolean | null;
  reestocado_em: string | null;
  /**
   * Uma devolução ANTERIOR e concluída deste mesmo item do pedido o marcou
   * "Não veio" (campo de `devolucao_detalhe`, migration 20261399992000).
   * Ausente em loja sem a migration: vale como `false`.
   */
  ja_pedido_e_nao_veio?: boolean;
}

export interface EventoDevolucao {
  id: number;
  de_status: StatusDevolucao | null;
  para_status: StatusDevolucao;
  ator: AtorDoEvento;
  nota: string | null;
  created_at: string;
}

export interface PedidoDaDevolucao {
  id: string;
  total: number;
  shipping: number;
  payment_method: string | null;
  payment_status: string | null;
  canal: string | null;
  customer_name: string | null;
  whatsapp: string | null;
  shipping_label_id: string | null;
  shipping_option_id: string | null;
}

/** Retorno de `devolucao_detalhe`: a linha inteira + itens, trilha e pedido. */
export interface DevolucaoDetalhe {
  id: string;
  protocolo: string;
  order_id: string;
  /**
   * Quem abriu (20261715000000). Ausente em banco sem a coluna: vale como
   * `cliente`.
   */
  origem?: "cliente" | "loja";
  tipo: TipoDevolucao;
  motivo: MotivoDevolucao;
  detalhe: string | null;
  resolucao_desejada: ResolucaoDevolucao;
  resolucao_final: ResolucaoDevolucao | null;
  modalidade: ModalidadeDevolucao;
  metodo_retorno: MetodoDevolucao;
  status: StatusDevolucao;
  valor_itens: number;
  valor_frete_ida: number;
  valor_reembolso: number | null;
  refund_id: string | null;
  reembolso_manual: boolean;
  fotos: string[];
  codigo_rastreio: string | null;
  codigo_postagem: string | null;
  /**
   * Achado 1 (rodada 6b, revisão de risco): `devolucao_detalhe` (75) já
   * devolvia esta coluna por `to_jsonb` da linha inteira — para o DONO da
   * devolução (RLS de `devolucoes` dá SELECT a ele) OU para o admin (`v_d
   * .user_id = auth.uid() OR is_admin()`); NÃO é admin-only, e o cliente já
   * recebe este campo desde a 75. Só o leitor do front descartava. Passa a
   * entrar no tipo para a ação de destravar um vínculo real preso
   * (`podeLiberarVinculoReverso`, usada só pelo painel do lojista — achado
   * 2, rodada 6c: o cartão do cliente nunca renderiza este campo, embora o
   * receba); pode ser um id real do Melhor Envio OU um token de reserva
   * (`reservando:<epoch>:<uuid>`) — o id sozinho não dá acesso a nada no
   * Melhor Envio, e quem decide se algo aparece na tela é
   * `podeLiberarVinculoReverso`, nunca a presença sozinha deste campo.
   */
  me_reverse_id: string | null;
  etiqueta_url: string | null;
  coleta_em: string | null;
  mensagem_loja: string | null;
  observacao_inspecao: string | null;
  entregue_em: string | null;
  prazo_ate: string;
  /** Retrato da política no momento do pedido (pode faltar em linha velha). */
  politica: PoliticaDevolucao | null;
  created_at: string;
  aprovada_em: string | null;
  postada_em: string | null;
  recebida_em: string | null;
  concluida_em: string | null;
  encerrada_em: string | null;
  itens: ItemDevolvido[];
  eventos: EventoDevolucao[];
  pedido: PedidoDaDevolucao | null;
}

export type ContagemPorStatus = Record<StatusDevolucao, number>;

/** Uma linha de `admin_devolucoes_listar().itens`. */
export interface LinhaDevolucaoAdmin {
  id: string;
  protocolo: string;
  order_id: string;
  cliente_nome: string | null;
  cliente_whatsapp: string | null;
  tipo: TipoDevolucao;
  motivo: MotivoDevolucao;
  status: StatusDevolucao;
  resolucao_desejada: ResolucaoDevolucao;
  metodo_retorno: MetodoDevolucao;
  modalidade: ModalidadeDevolucao;
  valor_itens: number;
  prazo_ate: string;
  created_at: string;
  /** Ver `ResumoDevolucao.desfeita_pela_loja`. */
  desfeita_pela_loja?: boolean;
}

export interface ListaDevolucoesAdmin {
  total: number;
  contagem: ContagemPorStatus;
  itens: LinhaDevolucaoAdmin[];
}

/**
 * Retorno de `admin_devolucao_liberar_vinculo_reverso` (20261179000000) —
 * achado 1, rodada 6b: a "saída" de painel para um vínculo real preso sem
 * código de postagem. `me_reverse_id_liberado` é o que foi solto (id real
 * ou token de reserva, tanto faz).
 */
export interface ResultadoLiberacaoVinculo {
  id: string;
  me_reverse_id_liberado: string | null;
}

/** Retorno de `admin_devolucao_concluir`. */
export interface ResultadoConclusao {
  id: string;
  status: StatusDevolucao;
  resolucao: ResolucaoDevolucao;
  valor_reembolso: number | null;
  refund_id: string | null;
  reembolso_manual: boolean;
  /** Só o que voltou À VENDA (desde a 20261642000000 não conta a peça sem tamanho). */
  reestocados: number;
  /**
   * Peças sem variação de produto que hoje tem tamanho ligado: esperam a
   * lojista escolher o tamanho na tela do produto (20261642000000). Ausente
   * em loja sem a migration: vale 0.
   */
  sem_tamanho: number;
  /**
   * Peças de produto EXCLUÍDO (o produto do item ou o pai da variação): voltaram
   * para a loja, mas não para o estoque nem para a espera do tamanho
   * (20261659000000). Ausente em loja sem a migration: vale 0.
   */
  fora_do_estoque: number;
}

/**
 * A conclusão lida pelo PAINEL: mais as peças que a loja ENTREGOU na troca e
 * saíram do estoque (20261683000000), com nome e tamanho. Vazio no reembolso,
 * no vale e em loja sem a migration. Fica fora de `ResultadoConclusao` porque o
 * leitor dela mora em `src/lib/devolucao-troca.ts`, que a vitrine não baixa.
 */
export interface ResultadoConclusaoDoPainel extends ResultadoConclusao {
  entregues: PecaEntregueNaConclusao[];
}

/** Uma peça entregue na troca, como `admin_devolucao_concluir` devolve. */
export interface PecaEntregueNaConclusao {
  product_id: string;
  variant_id: string | null;
  quantidade: number;
  produto: string;
  tamanho: string | null;
}

/** Uma peça que a lojista escolheu entregar na troca (`p_entregues`). */
export interface PecaParaEntregar {
  product_id: string;
  variant_id: string | null;
  quantidade: number;
}

/**
 * Retorno da edge `melhor-envio-etiqueta` (`gerar_devolucao_reversa`).
 * `me_reverse_id` fica de fora de propósito: pode ser token de reserva e
 * nunca é mostrado.
 */
export interface ResultadoEtiquetaReversa {
  /** Também é o código de rastreio dos Correios. */
  codigo_postagem: string;
  /** A declaração de conteúdo (DC-e) que o cliente imprime. */
  etiqueta_url: string | null;
  /** `already`: o código já existia (nada novo foi comprado). */
  ja_existia: boolean;
  /** Só numa geração nova (agora + 7 dias). */
  validade_ate: string | null;
  /** Só numa geração nova, e só quando `validade_ate` já passou. */
  expirado: boolean;
  /** DC-e ainda não veio do Melhor Envio: falta imprimir antes de postar. */
  dcePendente: boolean;
  /**
   * Achados R6/R8 (`devolucao.ts`) e A1 (revisão de risco de 26/09/2026): a
   * edge nunca devolve `ok: true` mudo — mensagem em pt-BR para o lojista
   * (DC-e pendente, código vencido, ou a devolução mudou de status durante o
   * checkout). `null` quando não há nada a avisar.
   */
  aviso: string | null;
}

/** Inspeção de um item na conclusão (`p_itens` de `admin_devolucao_concluir`). */
export interface InspecaoDoItem {
  item_id: string;
  condicao: CondicaoItemDevolvido;
  reestocar: boolean;
}
