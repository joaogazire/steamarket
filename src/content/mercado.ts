/** Leitura dos links de item das páginas da Steam e dos anúncios devolvidos pela consulta do Mercado. */
import type { Anuncio } from "../steam/cliente.ts";

/** Só o link do próprio item da Steam: https://steamcommunity.com/market/listings/<appid>/<nome>. */
export function lerLink(href: string | null): { appid: string; nome: string } | null {
  if (!href) return null;
  let u: URL;
  try {
    u = new URL(href, "https://steamcommunity.com/");
  } catch {
    return null;
  }
  if (u.origin !== "https://steamcommunity.com") return null;
  const m = /^\/market\/listings\/(\d{1,7})\/([^/]+)$/.exec(u.pathname);
  if (!m) return null;
  let nome: string;
  try {
    nome = decodeURIComponent(m[2] as string);
  } catch {
    return null;
  }
  return nome.length > 0 && nome.length <= 300 ? { appid: m[1] as string, nome } : null;
}

export interface LinhaLida {
  /** appid:nome do item; null se a Steam não mandou o nome */
  chave: string | null;
  preco: number;
  /** o que o vendedor recebe */
  liquido: number | null;
}

const chaveDe = (a: Anuncio): string | null => (a.nome ? `${a.appid}:${a.nome}` : null);

/** Anúncios com preço, prontos para somar. */
export function linhasParaSomar(lista: Anuncio[]): LinhaLida[] {
  return lista.flatMap((a) => (a.preco === null ? [] : [{ chave: chaveDe(a), preco: a.preco, liquido: a.liquido }]));
}

/** appid:nome do anúncio com esse id; null se não está na lista. */
export function chaveDoAnuncio(lista: Anuncio[], listingId: string): string | null {
  const a = lista.find((x) => x.listingId === listingId);
  return a ? chaveDe(a) : null;
}
