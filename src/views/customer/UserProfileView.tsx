import { ImagemComFallback } from "@/components/ui/custom/ImagemComFallback";
import { StarRating } from "@/components/ui/custom/StarRating";
import { Skeleton } from "@/components/ui/skeleton";
import { useStore } from "@/contexts/StoreContext";
import { mesAnoNoFusoDaLoja } from "@/lib/data-da-loja";
import { ehMarcadorDeFoto } from "@/lib/foto-do-produto";
import {
  PRAZO_DA_CONSULTA_DO_PAINEL_MS,
  aguardarComPrazo,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { supabase } from "@/lib/supabase";
import { tempoRelativo } from "@/lib/tempo-relativo";
import type { View } from "@/types";
import { CAPA_PADRAO_URL } from "@/utils/covers";
import { haptic } from "@/utils/haptic";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  Calendar,
  Check,
  HelpCircle,
  Star,
  User,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import "./perfil-desktop.css";

interface PublicProfile {
  id: string;
  nome_publico: string;
  avatar_url: string | null;
  created_at: string | null;
  cover_url: string | null;
}

interface ProductInfo {
  id: string;
  nome: string;
  imagem_url: string[] | string;
}

interface UserReview {
  id: string;
  product_id: string | null;
  rating: number;
  comment: string | null;
  created_at: string;
  verified: boolean | null;
  helpful: number | null;
  merchant_reply: string | null;
  product: ProductInfo | null;
}

interface UserQuestion {
  id: string;
  product_id: string | null;
  question: string;
  created_at: string;
  product: ProductInfo | null;
  answers: Array<{
    id: string;
    answer: string;
    created_at: string;
  }>;
}

interface UserProfileViewProps {
  userId: string;
  onNavigate: (view: View, id?: string) => void;
}

// Formato de retorno das RPCs `perfil_publico_avaliacoes`/
// `perfil_publico_perguntas` (migration 20261130000000) — o ÚNICO caminho de
// leitura desta tela, com ou sem sessão (ver comentário abaixo do effect).
// Nenhuma das duas devolve `user_id`: quem chama já conhece o autor pela
// navegação, e a vitrine não precisa expor o id de ninguém para renderizar a
// lista. `product_id` vem `null` junto com `produto_nome`/`produto_imagem_url`
// quando o produto não é público (inativo, apagado ou inexistente) — nunca
// fabricar um id de produto a partir da review/pergunta.
interface PerfilPublicoAvaliacaoRow {
  id: string;
  product_id: string | null;
  rating: number;
  comment: string | null;
  created_at: string;
  helpful: number | null;
  verified: boolean | null;
  merchant_reply: string | null;
  merchant_reply_at: string | null;
  produto_nome: string | null;
  produto_imagem_url: string | null;
}

interface PerfilPublicoPerguntaRow {
  id: string;
  product_id: string | null;
  question: string;
  created_at: string;
  produto_nome: string | null;
  produto_imagem_url: string | null;
  answers: Array<{ id: string; answer: string; created_at: string }> | null;
}

const containerVariants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: 0.05,
      delayChildren: 0.05,
    },
  },
} as const;

const itemVariants = {
  hidden: { opacity: 0, y: 15 },
  visible: {
    opacity: 1,
    y: 0,
    transition: {
      type: "spring",
      stiffness: 260,
      damping: 24,
    },
  },
} as const;

// Consulta da lista falhou: não é "vazio" (a pessoa pode ter várias).
function ErroDaLista({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="flex flex-col items-center rounded-3xl border border-zinc-100 bg-white px-6 py-12 text-center shadow-sm">
      <p className="text-sm font-bold tracking-tight text-zinc-900">
        Não conseguimos carregar
      </p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-3 min-h-11 rounded-full border border-zinc-200 px-5 py-2 text-xs font-bold uppercase tracking-wider text-zinc-900"
      >
        Tentar de novo
      </button>
    </div>
  );
}

export function UserProfileView({ userId, onNavigate }: UserProfileViewProps) {
  // ADMIN-091 (#202): esconde a nota das avaliações alheias exibidas aqui
  // quando `enableReviews` está desligado.
  const { config } = useStore();
  const [profile, setProfile] = useState<PublicProfile | null>(null);
  const [reviews, setReviews] = useState<UserReview[]>([]);
  const [questions, setQuestions] = useState<UserQuestion[]>([]);
  const [loading, setLoading] = useState(!!userId);
  // Falha de rede não é "usuário removido", e sub-consulta que falhou não
  // pode anunciar "0 Avaliações" — zero que quer dizer "não consegui medir".
  const [loadError, setLoadError] = useState(false);
  const [reviewsError, setReviewsError] = useState(false);
  const [questionsError, setQuestionsError] = useState(false);
  // Retry: remarca a tentativa e o effect refaz a carga.
  const [tentativa, setTentativa] = useState(0);
  const [activeTab, setActiveTab] = useState<"reviews" | "questions">(
    "reviews",
  );

  // Regra de produto (11/09/2026, invertida em 13/09/2026 — #487/#561): o
  // perfil público EXIGE login igual ao perfil próprio. O portão mora nas
  // listas de navegação do App.tsx (`handleNavigate` e a sincronização de
  // rota via `popstate`). Só o portão do `handleNavigate` grava `requested`
  // + o `id` no `history.state` — é o que `destinoPosLogin` usa para
  // devolver a pessoa a esta view, com o perfil pedido, depois de entrar.
  // Pela porta do `popstate` (URL direta, Voltar) o state do login fica sem
  // `requested` e sem `id`: após entrar a pessoa cai no perfil PRÓPRIO —
  // limitação conhecida, não regressão. Mesmo com o portão, a
  // carga de dados aqui segue UM CAMINHO SÓ, com ou sem sessão firme:
  // `AuthContext` hidrata `user` do cache local antes de falar com o
  // servidor, e uma sessão em cache com token expirado/irrecuperável cairia
  // num ramo por tabela e, com a migration 20261111000000 aplicada, veria
  // "—" PERMANENTE. Por isso `reviews`/`questions` do autor se leem SEMPRE
  // pelas duas funções da vitrine (nunca devolvem `user_id`). Efeito
  // visível: o próprio autor e o admin veem aqui só o que é público (a
  // pendente não aparece aqui; a moderação tem a tela dela).
  useEffect(() => {
    if (!userId) return;

    const loadPublicProfileData = async () => {
      setLoading(true);
      setLoadError(false);
      try {
        // 1. Fetch public profile details. PGRST116 = 0 linhas: o perfil
        // NÃO EXISTE e a mensagem atual ("não encontrado/removido") é
        // verdade. 22P02 = o id do link nem é um uuid (link truncado): também
        // não existe, e "tentar de novo" repetiria o mesmo link. Qualquer
        // outro erro é FALHA — e falha não pode virar "usuário removido" na
        // tela de quem só teve a rede oscilando.
        const { data: profileData, error: profileError } =
          await aguardarComPrazo(
            Promise.resolve(
              supabase
                .from("public_profiles")
                .select("id, nome_publico, avatar_url, created_at, cover_url")
                .eq("id", userId)
                .single(),
            ),
            PRAZO_DA_CONSULTA_DO_PAINEL_MS,
            erroDeConsultaSemResposta,
          );

        if (profileError) {
          const codigoDoErro = (profileError as { code?: string }).code;
          if (codigoDoErro !== "PGRST116" && codigoDoErro !== "22P02") {
            setLoadError(true);
            return;
          }
          setProfile(null);
          return;
        }
        setProfile(profileData as PublicProfile);

        // 2. Fetch public reviews — cada sub-consulta com seu próprio erro:
        // uma falhar não pode apagar o resto nem mentir zero no contador.
        try {
          const { data, error } = await aguardarComPrazo(
            Promise.resolve(
              supabase.rpc("perfil_publico_avaliacoes", { p_autor: userId }),
            ),
            PRAZO_DA_CONSULTA_DO_PAINEL_MS,
            erroDeConsultaSemResposta,
          );
          if (error) throw error;
          const reviewsData = ((data || []) as PerfilPublicoAvaliacaoRow[]).map(
            (row): UserReview => ({
              id: row.id,
              product_id: row.product_id,
              rating: row.rating,
              comment: row.comment,
              created_at: row.created_at,
              verified: row.verified,
              helpful: row.helpful,
              merchant_reply: row.merchant_reply,
              // Nunca fabricar id: só monta `product` quando o nome E o id
              // vieram preenchidos (produto público). Review de produto não
              // público mostra o placeholder e não navega.
              product:
                row.produto_nome && row.product_id
                  ? {
                      id: row.product_id,
                      nome: row.produto_nome,
                      imagem_url: row.produto_imagem_url ?? "",
                    }
                  : null,
            }),
          );
          setReviews(reviewsData);
          setReviewsError(false);
        } catch (err) {
          console.error("Error loading public reviews:", err);
          setReviewsError(true);
        }

        // 3. Fetch public questions with product details and answers
        try {
          const { data, error } = await aguardarComPrazo(
            Promise.resolve(
              supabase.rpc("perfil_publico_perguntas", { p_autor: userId }),
            ),
            PRAZO_DA_CONSULTA_DO_PAINEL_MS,
            erroDeConsultaSemResposta,
          );
          if (error) throw error;
          const questionsData = (
            (data || []) as PerfilPublicoPerguntaRow[]
          ).map(
            (row): UserQuestion => ({
              id: row.id,
              product_id: row.product_id,
              question: row.question,
              created_at: row.created_at,
              // Mesma regra da avaliação: nunca fabricar id.
              product:
                row.produto_nome && row.product_id
                  ? {
                      id: row.product_id,
                      nome: row.produto_nome,
                      imagem_url: row.produto_imagem_url ?? "",
                    }
                  : null,
              answers: row.answers ?? [],
            }),
          );
          setQuestions(questionsData);
          setQuestionsError(false);
        } catch (err) {
          console.error("Error loading public questions:", err);
          setQuestionsError(true);
        }
      } catch (err) {
        console.error("Error loading public profile data:", err);
        setLoadError(true);
      } finally {
        setLoading(false);
      }
    };

    loadPublicProfileData();
  }, [userId, tentativa]);

  const handleProductClick = (productId: string) => {
    haptic.light();
    onNavigate("product-detail", productId);
  };

  const formattedMemberSince = useMemo(() => {
    const mesAno = mesAnoNoFusoDaLoja(profile?.created_at, "longo");
    return mesAno ? `Membro desde ${mesAno}` : "";
  }, [profile]);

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

  const getProductImage = (product: ProductInfo | null) => {
    const primeira = Array.isArray(product?.imagem_url)
      ? product.imagem_url[0]
      : product?.imagem_url;
    return primeira && !ehMarcadorDeFoto(primeira) ? primeira : "";
  };

  if (loading) {
    return (
      <div
        data-perfil-desktop="publico"
        className="pb-customer min-h-full bg-gradient-to-b from-white to-zinc-50/50"
      >
        {/* Banner Skeleton */}
        <div
          data-perfil-peca="capa"
          className="relative h-44 w-full animate-pulse bg-zinc-100"
        />

        <div
          data-perfil-peca="grade"
          className="relative z-10 mx-auto -mt-12 max-w-md space-y-6 px-4 lg:max-w-2xl"
        >
          {/* Header Skeleton */}
          <div
            data-perfil-peca="identidade"
            className="flex flex-col items-center"
          >
            <Skeleton className="size-24 rounded-[28px] border-[6px] border-white bg-zinc-200 shadow-premium" />
            <Skeleton className="mt-4 h-7 w-48 rounded-lg" />
            <Skeleton className="mt-2 h-4 w-36 rounded-lg" />
          </div>

          {/* Stats Skeleton */}
          <div data-perfil-peca="contagens" className="grid grid-cols-2 gap-4">
            <Skeleton className="h-16 rounded-2xl bg-zinc-100" />
            <Skeleton className="h-16 rounded-2xl bg-zinc-100" />
          </div>

          {/* Tabs Skeleton */}
          <div
            data-perfil-peca="atividade"
            className="flex border-b border-zinc-100"
          >
            <Skeleton className="h-10 w-1/2 rounded-t-lg" />
            <Skeleton className="h-10 w-1/2 rounded-t-lg" />
          </div>

          {/* Content List Skeleton */}
          <div data-perfil-peca="atividade" className="space-y-4">
            {[1, 2].map((i) => (
              <Skeleton
                key={i}
                className="h-32 w-full rounded-3xl bg-zinc-100"
              />
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div
        data-perfil-desktop="publico"
        data-perfil-peca="estado"
        className="pb-customer flex min-h-full flex-col items-center justify-center bg-card p-6 text-center"
      >
        <div className="mb-4 flex size-16 items-center justify-center rounded-3xl bg-amber-50 text-amber-500">
          <User className="size-8" />
        </div>
        <h3 className="text-lg font-bold text-foreground">
          Não conseguimos carregar este perfil
        </h3>
        <p className="mt-1 max-w-xs text-sm leading-relaxed text-muted-foreground">
          Verifique sua conexão e tente de novo.
        </p>
        <button
          onClick={() => setTentativa((t) => t + 1)}
          className="mt-6 flex items-center gap-2 rounded-full border border-zinc-200 px-6 py-3 text-xs font-bold uppercase tracking-wider text-foreground shadow-sm transition-all hover:bg-muted active:scale-95"
        >
          Tentar de novo
        </button>
      </div>
    );
  }

  if (!profile) {
    return (
      <div
        data-perfil-desktop="publico"
        data-perfil-peca="estado"
        className="pb-customer flex min-h-full flex-col items-center justify-center bg-card p-6 text-center"
      >
        <div className="mb-4 flex size-16 items-center justify-center rounded-3xl bg-red-50 text-red-500">
          <User className="size-8" />
        </div>
        <h3 className="text-lg font-bold text-foreground">
          Usuário não encontrado
        </h3>
        <p className="mt-1 max-w-xs text-sm leading-relaxed text-muted-foreground">
          O perfil público solicitado não está disponível ou o usuário foi
          removido.
        </p>
        <button
          onClick={() => {
            haptic.light();
            onNavigate("home");
          }}
          className="mt-6 flex items-center gap-2 rounded-full border border-zinc-200 px-6 py-3 text-xs font-bold uppercase tracking-wider text-foreground shadow-sm transition-all hover:bg-muted active:scale-95"
        >
          <ArrowLeft className="size-4" /> Voltar para o Início
        </button>
      </div>
    );
  }

  return (
    <div
      data-perfil-desktop="publico"
      className="pb-customer min-h-full bg-gradient-to-b from-white to-zinc-50/50"
    >
      {/* Header Cover Banner */}
      <div
        data-perfil-peca="capa"
        className="group relative h-44 w-full overflow-hidden bg-zinc-100 shadow-inner lg:mx-auto lg:max-w-2xl lg:rounded-3xl"
      >
        <ImagemComFallback
          src={profile.cover_url || CAPA_PADRAO_URL}
          alt="Capa de Perfil"
          className="group-hover:scale-102 size-full object-cover transition-transform duration-700"
          fallback={
            profile.cover_url && profile.cover_url !== CAPA_PADRAO_URL ? (
              <img
                src={CAPA_PADRAO_URL}
                alt="Capa de Perfil"
                className="group-hover:scale-102 size-full object-cover transition-transform duration-700"
              />
            ) : (
              <div aria-hidden="true" className="size-full bg-zinc-100" />
            )
          }
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black/25 via-transparent to-black/10" />
      </div>

      <motion.div
        variants={containerVariants}
        initial="hidden"
        animate="visible"
        data-perfil-peca="grade"
        className="mx-auto max-w-md space-y-6 px-4 lg:max-w-2xl"
      >
        {/* Avatar and Main Info - Overlapping Cover */}
        <motion.div
          variants={itemVariants}
          data-perfil-peca="identidade"
          className="relative z-10 -mt-12 flex flex-col items-center justify-center pb-2"
        >
          <div className="hover:scale-102 mb-3 flex size-24 items-center justify-center overflow-hidden rounded-[28px] border-[6px] border-white bg-white shadow-premium transition-transform duration-300">
            <ImagemComFallback
              src={profile.avatar_url || undefined}
              alt={profile.nome_publico || "Cliente"}
              className="size-full object-cover duration-300 animate-in fade-in"
              fallback={
                <div className="flex size-full select-none items-center justify-center bg-gradient-to-br from-zinc-100 to-zinc-200 text-xl font-bold text-zinc-700 duration-300 animate-in fade-in">
                  {getInitials(profile.nome_publico || "Cliente")}
                </div>
              }
            />
          </div>

          <h1 className="flex items-center justify-center gap-1.5 text-2xl font-black leading-none tracking-tighter text-zinc-900">
            {profile.nome_publico || "Cliente"}
          </h1>

          {formattedMemberSince && (
            <div className="mt-2 flex items-center gap-1 rounded-full border border-zinc-200/20 bg-zinc-100/60 px-3 py-1 text-[10px] font-bold uppercase tracking-widest text-zinc-400">
              <Calendar className="size-3 text-zinc-400" />
              {formattedMemberSince}
            </div>
          )}
        </motion.div>

        {/* Profile Stats Grid */}
        <motion.div
          variants={itemVariants}
          data-perfil-peca="contagens"
          className="grid grid-cols-2 gap-3.5"
        >
          <div className="group flex flex-col items-center justify-center rounded-3xl border border-zinc-100 bg-white p-4 text-center shadow-sm transition-all duration-300 hover:shadow-md">
            <span className="text-2xl font-black leading-none tracking-tight text-zinc-950 transition-transform duration-300 group-hover:scale-110">
              {/* Falha da sub-consulta não conta zero: "—" é não sei, 0 é zero. */}
              {reviewsError ? "—" : reviews.length}
            </span>
            <span className="mt-1 text-xs font-black uppercase tracking-widest text-zinc-600">
              Avaliações
            </span>
          </div>
          <div className="group flex flex-col items-center justify-center rounded-3xl border border-zinc-100 bg-white p-4 text-center shadow-sm transition-all duration-300 hover:shadow-md">
            <span className="text-2xl font-black leading-none tracking-tight text-zinc-950 transition-transform duration-300 group-hover:scale-110">
              {questionsError ? "—" : questions.length}
            </span>
            <span className="mt-1 text-xs font-black uppercase tracking-widest text-zinc-600">
              Perguntas
            </span>
          </div>
        </motion.div>

        {/* Activity Tabs */}
        <motion.div
          variants={itemVariants}
          data-perfil-peca="atividade"
          className="space-y-4"
        >
          {/* Tab Navigation */}
          <div
            role="tablist"
            aria-label="Atividade do perfil"
            className="relative flex border-b border-zinc-100"
          >
            <button
              role="tab"
              aria-selected={activeTab === "reviews"}
              onClick={() => {
                haptic.light();
                setActiveTab("reviews");
              }}
              className={`relative flex h-11 flex-1 items-center justify-center text-xs font-black uppercase tracking-wider transition-colors ${activeTab === "reviews" ? "text-zinc-950" : "text-zinc-600"}`}
            >
              Avaliações
              {activeTab === "reviews" && (
                <motion.div
                  layoutId="publicProfileActiveTabLine"
                  className="absolute inset-x-0 bottom-0 h-[2px] bg-zinc-950"
                  transition={{ type: "spring", stiffness: 380, damping: 30 }}
                />
              )}
            </button>
            <button
              role="tab"
              aria-selected={activeTab === "questions"}
              onClick={() => {
                haptic.light();
                setActiveTab("questions");
              }}
              className={`relative flex h-11 flex-1 items-center justify-center text-xs font-black uppercase tracking-wider transition-colors ${activeTab === "questions" ? "text-zinc-950" : "text-zinc-600"}`}
            >
              Perguntas
              {activeTab === "questions" && (
                <motion.div
                  layoutId="publicProfileActiveTabLine"
                  className="absolute inset-x-0 bottom-0 h-[2px] bg-zinc-950"
                  transition={{ type: "spring", stiffness: 380, damping: 30 }}
                />
              )}
            </button>
          </div>

          {/* Tab Contents */}
          <div className="min-h-[200px]">
            <AnimatePresence mode="wait">
              {activeTab === "reviews" ? (
                <motion.div
                  key="reviews-tab"
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  transition={{ duration: 0.2 }}
                  className="space-y-4"
                >
                  {reviewsError ? (
                    <ErroDaLista onRetry={() => setTentativa((t) => t + 1)} />
                  ) : reviews.length === 0 ? (
                    <div className="flex flex-col items-center rounded-3xl border border-zinc-100 bg-white px-6 py-12 text-center shadow-sm">
                      <div className="mb-3 flex size-12 items-center justify-center rounded-2xl border border-zinc-200/50 bg-zinc-50 text-zinc-300">
                        <Star className="size-5" />
                      </div>
                      <p className="text-sm font-bold tracking-tight text-zinc-900">
                        Nenhuma avaliação
                      </p>
                      <p className="mt-1 text-xs text-zinc-500">
                        Nenhuma avaliação publicada ainda.
                      </p>
                    </div>
                  ) : (
                    reviews.map((rev) => (
                      <div
                        key={rev.id}
                        data-perfil-peca="publicacao"
                        className="space-y-3.5 rounded-3xl border border-zinc-100 bg-white p-4 shadow-sm transition-all duration-300 hover:shadow-md"
                      >
                        {/* Product Header (Clickable) */}
                        {rev.product && (
                          <div
                            role="button"
                            tabIndex={0}
                            onClick={() => handleProductClick(rev.product!.id)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                handleProductClick(rev.product!.id);
                              }
                            }}
                            className="flex cursor-pointer items-center gap-2.5 rounded-2xl border border-zinc-200/30 bg-zinc-50/60 p-2 transition-colors duration-200 hover:bg-zinc-50 focus:outline-none focus:ring-1 focus:ring-zinc-900 active:scale-[0.99]"
                          >
                            <ImagemComFallback
                              src={getProductImage(rev.product)}
                              alt={rev.product.nome}
                              className="size-10 rounded-xl border border-zinc-200/50 bg-white object-cover"
                            />
                            <div className="min-w-0 flex-1">
                              <p className="text-[10px] font-black uppercase tracking-widest text-zinc-400">
                                Avaliou o produto
                              </p>
                              <p className="truncate text-xs font-bold tracking-tight text-zinc-800">
                                {rev.product.nome}
                              </p>
                            </div>
                          </div>
                        )}

                        {/* Review Body */}
                        <div className="space-y-1.5 pl-0.5">
                          <div className="flex items-center justify-between">
                            {/* ADMIN-091 (#202): só a nota some com o
                                interruptor desligado -- o comentário
                                continua, não é dado de avaliação (nota). Com
                                `justify-between` e um filho só, o timestamp
                                alinha no início sozinho, sem buraco. */}
                            {config.enableReviews && (
                              <StarRating
                                rating={rev.rating}
                                size={11}
                                readonly
                              />
                            )}
                            <span className="text-xs font-medium uppercase tracking-wider text-zinc-600">
                              {tempoRelativo(rev.created_at)}
                            </span>
                          </div>

                          {rev.comment && (
                            <p className="whitespace-pre-wrap break-words text-xs font-medium leading-relaxed text-zinc-700">
                              {rev.comment}
                            </p>
                          )}

                          {rev.verified && (
                            <div className="mt-1 flex items-center gap-0.5 text-xs font-bold uppercase tracking-widest text-emerald-700">
                              <Check className="size-2.5" />
                              Compra verificada
                            </div>
                          )}
                        </div>

                        {/* Merchant Reply */}
                        {rev.merchant_reply && (
                          <div className="relative rounded-2xl border border-zinc-100 bg-zinc-50/80 p-3.5 pl-4 text-[11px]">
                            <div className="absolute inset-y-3.5 left-0 w-1 rounded-r-full bg-zinc-950" />
                            <div className="mb-1 flex items-center gap-1.5">
                              <span className="text-xs font-black uppercase tracking-wider text-zinc-900">
                                Resposta da Loja
                              </span>
                              <span className="flex size-3 select-none items-center justify-center rounded-full bg-zinc-950 text-[6px] font-bold text-white">
                                ✓
                              </span>
                            </div>
                            <p className="whitespace-pre-wrap break-words font-medium italic text-zinc-600">
                              "{rev.merchant_reply}"
                            </p>
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </motion.div>
              ) : (
                <motion.div
                  key="questions-tab"
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  transition={{ duration: 0.2 }}
                  className="space-y-4"
                >
                  {questionsError ? (
                    <ErroDaLista onRetry={() => setTentativa((t) => t + 1)} />
                  ) : questions.length === 0 ? (
                    <div className="flex flex-col items-center rounded-3xl border border-zinc-100 bg-white px-6 py-12 text-center shadow-sm">
                      <div className="mb-3 flex size-12 items-center justify-center rounded-2xl border border-zinc-200/50 bg-zinc-50 text-zinc-300">
                        <HelpCircle className="size-5" />
                      </div>
                      <p className="text-sm font-bold tracking-tight text-zinc-900">
                        Nenhuma pergunta
                      </p>
                      <p className="mt-1 text-xs text-zinc-500">
                        Este usuário ainda não fez nenhuma pergunta sobre
                        produtos.
                      </p>
                    </div>
                  ) : (
                    questions.map((q) => (
                      <div
                        key={q.id}
                        data-perfil-peca="publicacao"
                        className="space-y-3.5 rounded-3xl border border-zinc-100 bg-white p-4 shadow-sm transition-all duration-300 hover:shadow-md"
                      >
                        {/* Product Header (Clickable) */}
                        {q.product && (
                          <div
                            role="button"
                            tabIndex={0}
                            onClick={() => handleProductClick(q.product!.id)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                handleProductClick(q.product!.id);
                              }
                            }}
                            className="flex cursor-pointer items-center gap-2.5 rounded-2xl border border-zinc-200/30 bg-zinc-50/60 p-2 transition-colors duration-200 hover:bg-zinc-50 focus:outline-none focus:ring-1 focus:ring-zinc-900 active:scale-[0.99]"
                          >
                            <ImagemComFallback
                              src={getProductImage(q.product)}
                              alt={q.product.nome}
                              className="size-10 rounded-xl border border-zinc-200/50 bg-white object-cover"
                            />
                            <div className="min-w-0 flex-1">
                              <p className="text-[10px] font-black uppercase tracking-widest text-zinc-400">
                                Perguntou sobre o produto
                              </p>
                              <p className="truncate text-xs font-bold tracking-tight text-zinc-800">
                                {q.product.nome}
                              </p>
                            </div>
                          </div>
                        )}

                        {/* Question Text */}
                        <div className="space-y-1 pl-0.5">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-black uppercase tracking-widest text-zinc-600">
                              Dúvida enviada
                            </span>
                            <span className="text-xs font-medium uppercase tracking-wider text-zinc-600">
                              {tempoRelativo(q.created_at)}
                            </span>
                          </div>
                          <p className="break-words text-xs font-bold leading-relaxed text-zinc-900 md:text-sm">
                            {q.question}
                          </p>
                        </div>

                        {/* Answer List */}
                        {q.answers && q.answers.length > 0 && (
                          <div className="space-y-2 border-t border-zinc-100 pt-2">
                            {q.answers.map((ans) => (
                              <div
                                key={ans.id}
                                className="relative rounded-2xl border border-zinc-100 bg-zinc-50/80 p-3.5 pl-4 text-[11px]"
                              >
                                <div className="absolute inset-y-3.5 left-0 w-1 rounded-r-full bg-zinc-950" />
                                <div className="mb-1 flex items-center justify-between gap-1.5">
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-xs font-black uppercase tracking-wider text-zinc-900">
                                      Resposta da Equipe
                                    </span>
                                    <span className="flex size-3 select-none items-center justify-center rounded-full bg-zinc-950 text-[6px] font-bold text-white">
                                      ✓
                                    </span>
                                  </div>
                                  <span className="text-xs font-medium uppercase tracking-wider text-zinc-600">
                                    {tempoRelativo(ans.created_at)}
                                  </span>
                                </div>
                                <p className="whitespace-pre-line break-words pl-0.5 font-medium italic text-zinc-700">
                                  "{ans.answer}"
                                </p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </motion.div>
      </motion.div>
    </div>
  );
}
