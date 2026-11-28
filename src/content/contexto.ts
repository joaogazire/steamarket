/** Lê da página do inventário o que a extensão precisa: steamid, sessão, moeda, país e posse. */
import { REGRA_PADRAO, type RegraTaxa } from "../core/tipos.ts";

export interface ContextoPagina {
  steamid: string;
  sessionid: string;
  moeda: number;
  pais: string;
  proprio: boolean;
  regra: RegraTaxa;
}

/** Regra de taxas da carteira; campo ausente usa o padrão, campo inválido derruba tudo para o padrão. */
function lerRegra(c: Record<string, unknown> | undefined): RegraTaxa {
  if (!c) return REGRA_PADRAO;
  const num = (v: unknown, padrao: number): number => (v === undefined ? padrao : Number(v));
  const r: RegraTaxa = {
    taxaSteam: num(c.wallet_fee_percent, REGRA_PADRAO.taxaSteam),
    taxaJogo: num(c.wallet_publisher_fee_percent_default, REGRA_PADRAO.taxaJogo),
    minimo: num(c.wallet_market_minimum, REGRA_PADRAO.minimo),
    incremento: num(c.wallet_currency_increment, REGRA_PADRAO.incremento),
  };
  const taxaOk = (t: number) => Number.isFinite(t) && t >= 0 && t < 1;
  const inteiroOk = (n: number) => Number.isSafeInteger(n) && n >= 1;
  return taxaOk(r.taxaSteam) && taxaOk(r.taxaJogo) && inteiroOk(r.minimo) && inteiroOk(r.incremento) ? r : REGRA_PADRAO;
}

export function lerContexto(w: Record<string, unknown>): ContextoPagina | null {
  const steamid = w.g_steamID;
  const sessionid = w.g_sessionID;
  const carteira = w.g_rgWalletInfo as Record<string, unknown> | undefined;
  const moeda = carteira?.wallet_currency;
  const paisBruto = w.g_strCountryCode ?? "US";
  if (typeof steamid !== "string" || !/^\d{17}$/.test(steamid)) return null;
  if (typeof sessionid !== "string" || !/^[A-Za-z0-9]{1,64}$/.test(sessionid)) return null;
  if (typeof moeda !== "number" || !Number.isInteger(moeda) || moeda <= 0) return null;
  if (typeof paisBruto !== "string" || !/^[A-Z]{2}$/.test(paisBruto)) return null;
  return { steamid, sessionid, moeda, pais: paisBruto, proprio: w.g_bViewingOwnProfile === 1 || w.g_bViewingOwnProfile === true, regra: lerRegra(carteira) };
}

/** O hash da página do inventário é `#appid_contextid` ou só `#appid` (contexto 2; no Steam, 6). */
export function lerAppDoHash(hash: string): { appid: string; contextid: string } | null {
  const m = /^#(\d{1,7})(?:_(\d{1,3}))?$/.exec(hash);
  if (!m) return null;
  const appid = m[1] as string;
  return { appid, contextid: m[2] ?? (appid === "753" ? "6" : "2") };
}

/** App aberto no inventário: pelo hash da URL ou, sem ele, pela aba de jogo ativa da página. */
export function lerAppDaPagina(doc: Document, hash: string): { appid: string; contextid: string } | null {
  const doHash = lerAppDoHash(hash);
  if (doHash) return doHash;
  const aba = doc.querySelector("a.games_list_tab.active[href^='#']");
  return aba ? lerAppDoHash(new URL(aba.getAttribute("href") ?? "", "https://x.invalid/").hash) : null;
}

/**
 * Contexto da página nova do mercado (app React, nov/2026), que não tem mais g_steamID/g_sessionID/g_rgWalletInfo:
 * steamid e país no `UserConfig`, moeda da carteira no `queryData` do SSR, sessão no cookie `sessionid`.
 * As taxas não vêm na página: usa a regra padrão da Steam (5% + 10%, mínimo 1).
 */
export function lerContextoMercado(w: Record<string, unknown>, cookie: string): ContextoPagina | null {
  const u = w.UserConfig as Record<string, unknown> | undefined;
  const steamid = u?.steamid;
  const pais = u?.country_code;
  if (typeof steamid !== "string" || !/^\d{17}$/.test(steamid)) return null;
  if (typeof pais !== "string" || !/^[A-Z]{2}$/.test(pais)) return null;
  const sessionid = /(?:^|;\s*)sessionid=([^;]*)/.exec(cookie)?.[1] ?? "";
  if (!/^[A-Za-z0-9]{1,64}$/.test(sessionid)) return null;
  const ssr = w.SSR as { renderContext?: { queryData?: unknown } } | undefined;
  const qd = ssr?.renderContext?.queryData;
  if (typeof qd !== "string" || qd.length > 20_000_000) return null;
  let moeda: unknown;
  try {
    const dados = JSON.parse(qd) as { queries?: { queryKey?: unknown[]; state?: { data?: { currency_code?: unknown } } }[] };
    moeda = dados.queries?.find((q) => Array.isArray(q.queryKey) && q.queryKey[0] === "CurrentUserWalletDetails")?.state?.data?.currency_code;
  } catch {
    return null;
  }
  if (typeof moeda !== "number" || !Number.isInteger(moeda) || moeda <= 0) return null;
  return { steamid, sessionid, moeda, pais, proprio: true, regra: REGRA_PADRAO };
}

export interface AbaJogo {
  appid: string;
  contextid: string;
  /** nome do jogo na aba (texto da página, cortado) */
  nome: string;
}

/** Jogos que a página do inventário lista nas abas (`a.games_list_tab`), sem repetir. */
export function lerAbasDeJogos(doc: Document): AbaJogo[] {
  const saida: AbaJogo[] = [];
  const vistos = new Set<string>();
  for (const a of doc.querySelectorAll("a.games_list_tab[href^='#']")) {
    const app = lerAppDoHash(new URL(a.getAttribute("href") ?? "", "https://x.invalid/").hash);
    if (!app) continue;
    const id = `${app.appid}_${app.contextid}`;
    if (vistos.has(id)) continue;
    vistos.add(id);
    const nome = (a.querySelector(".games_list_tab_name")?.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
    saida.push({ ...app, nome: nome || app.appid });
  }
  return saida;
}
