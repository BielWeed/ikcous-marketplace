import { cupomDoBanco } from "@/lib/cupom-do-banco";
import { supabase } from "@/lib/supabase";
import {
  avancarGeracaoDosCachesDeAdmin,
  lerGeracaoDosCachesDeAdmin,
} from "./admin-cache-generation";
import {
  CHAVE_INICIAL_DE_CLIENTES,
  CONSULTA_INICIAL_DE_CLIENTES,
} from "./admin-customers-query";

export { lerGeracaoDosCachesDeAdmin } from "./admin-cache-generation";

export interface Customer {
  id: string;
  email: string | null;
  full_name: string | null;
  phone: string | null;
  role: string;
  created_at: string;
  orders_count?: number;
  total_spent?: number;
  last_order_date?: string;
  avatar_url?: string;
  is_push_subscribed?: boolean;
}

export let cachedCustomersData: {
  chave: string;
  customers: Customer[];
  total: number;
  stats: {
    total_customers: number;
    global_ltv: number;
    global_orders: number;
    new_customers_30d: number;
  };
} | null = null;

export function setCachedCustomersData(data: typeof cachedCustomersData) {
  cachedCustomersData = data;
}

export async function prefetchCustomersData() {
  if (cachedCustomersData?.chave === CHAVE_INICIAL_DE_CLIENTES) {
    return;
  }
  const geracao = lerGeracaoDosCachesDeAdmin();
  try {
    const { data, error } = await (supabase.rpc as any)(
      "get_admin_customers_paged",
      CONSULTA_INICIAL_DE_CLIENTES,
    );
    if (!error && data && geracao === lerGeracaoDosCachesDeAdmin()) {
      cachedCustomersData = {
        chave: CHAVE_INICIAL_DE_CLIENTES,
        customers: data.data || [],
        total: data.total_count || 0,
        stats: data.stats,
      };
    }
  } catch (e) {
    console.error("Prefetch customers failed:", e);
  }
}

// Memory caches for admin sub-sections (SWR support)
export let cachedCouponsData: any[] | null = null;
export let cachedReviewsData: any[] | null = null;
export let cachedQuestionsData: any[] | null = null;

export function setCachedCouponsData(data: any[] | null) {
  cachedCouponsData = data;
}

export function setCachedReviewsData(data: any[] | null) {
  cachedReviewsData = data;
}

export function setCachedQuestionsData(data: any[] | null) {
  cachedQuestionsData = data;
}

// admin_cache-17 — as quatro variáveis de módulo acima sobrevivem à troca de
// sessão na mesma aba/PWA: são cache em memória, sem chave de usuário, e
// nenhum caminho de logout as tocava (clearLocalUserData, em
// AuthContext.tsx, só varria localStorage). Num tablet de balcão
// compartilhado, o próximo login via `onAuthStateChange` reaproveitava o
// cache de nome/telefone/LTV do lojista anterior (ver os `if (cached... &&
// ...length > 0) return;` acima). Função ÚNICA de limpeza, chamada por
// `clearLocalUserData()` (cobre os dois caminhos de saída: SIGNED_OUT e o
// fallback de erro do `logout`) e também quando o `onAuthStateChange` detecta
// troca de uid sem SIGNED_OUT explícito entre as duas sessões.
export function limparCachesDeAdmin() {
  // Consultas iniciadas na sessão anterior não podem repopular o cache limpo.
  avancarGeracaoDosCachesDeAdmin();
  cachedCustomersData = null;
  cachedCouponsData = null;
  cachedReviewsData = null;
  cachedQuestionsData = null;
}

// Prefetch for coupons
export async function prefetchCouponsData() {
  if (cachedCouponsData && cachedCouponsData.length > 0) {
    return;
  }
  const geracao = lerGeracaoDosCachesDeAdmin();
  try {
    const { data, error } = await supabase
      .from("coupons")
      .select("*")
      .order("created_at", { ascending: false });

    if (!error && data && geracao === lerGeracaoDosCachesDeAdmin()) {
      // PAINEL-12 + frente B: o mapeador único do cupom.
      cachedCouponsData = data.map((c) => cupomDoBanco(c));
    }
  } catch (e) {
    console.error("Prefetch coupons failed:", e);
  }
}

// Prefetch for reviews
export async function prefetchReviewsData() {
  if (cachedReviewsData && cachedReviewsData.length > 0) {
    return;
  }
  const geracao = lerGeracaoDosCachesDeAdmin();
  try {
    // Fetch first page of reviews via standard pagination RPC
    const { data, error } = await (supabase.rpc as any)(
      "get_admin_reviews_paged",
      {
        p_search: "",
        p_rating: "all",
        p_page: 0,
        p_page_size: 20,
      },
    );

    if (!error && data && geracao === lerGeracaoDosCachesDeAdmin()) {
      const reviewsList = data.data || [];

      const formatted = reviewsList.map((item: any) => ({
        id: item.id,
        productId: item.product_id,
        userId: item.user_id,
        customerName: item.user?.full_name || "Anônimo",
        productName: item.product?.nome || "Produto removido",
        rating: item.rating,
        comment: item.comment || "",
        verified: item.verified ?? false,
        // Mesmo mapeamento do useReviews: sem o status, a moderação pendente
        // aparece como publicada (sem selo nem botão de aprovar) na 1ª abertura.
        status: item.status ?? "publicada",
        helpful: item.helpful ?? 0,
        createdAt: item.created_at,
        merchantReply: item.merchant_reply,
      }));

      cachedReviewsData = formatted;
    }
  } catch (e) {
    console.error("Prefetch reviews failed:", e);
  }
}

// Prefetch for Q&A questions
export async function prefetchQAData() {
  if (cachedQuestionsData && cachedQuestionsData.length > 0) {
    return;
  }
  const geracao = lerGeracaoDosCachesDeAdmin();
  try {
    // Fetch first page of pending questions via standard select
    const { data, error } = await supabase
      .from("questions" as any)
      .select(`
                *,
                user:public_profiles(full_name),
                product:produtos(nome, imagem_url),
                answers:answers(*)
            `)
      .order("created_at", { ascending: false })
      .range(0, 9); // Page 0, PageSize 10

    if (!error && data && geracao === lerGeracaoDosCachesDeAdmin()) {
      const formatted = data.map((item: any) => ({
        id: item.id,
        userId: item.user_id,
        productId: item.product_id,
        productName: item.product?.nome || "Produto Indisponível",
        productImage: item.product?.imagem_url || undefined,
        customerName: item.user?.full_name || "Usuário Anônimo",
        question: item.question,
        createdAt: item.created_at,
        isVerified: item.is_verified ?? false,
        answers: (item.answers || []).map((ans: any) => ({
          id: ans.id,
          questionId: ans.question_id,
          answer: ans.answer,
          createdAt: ans.created_at,
          role: ans.role || "user",
        })),
      }));

      cachedQuestionsData = formatted;
    }
  } catch (e) {
    console.error("Prefetch Q&A failed:", e);
  }
}
