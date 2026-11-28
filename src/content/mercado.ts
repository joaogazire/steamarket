/**
 * HTML de /market/mylistings (o `results_html` do JSON): a Steam ainda devolve as linhas no formato antigo
 * (`.market_listing_row#mylisting_<id>`), mesmo depois que a página /market virou app React (nov/2026).
 * A página em si é tratada em grade-mercado.ts.
 */
import { textoParaCentavos } from "../steam/cliente.ts";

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

function lerPreco(row: HTMLElement): number | null {
  const cel = row.querySelector(".market_listing_my_price");
  if (!cel) return null;
  const alvo = cel.querySelector("span[title]") ?? [...cel.querySelectorAll("span")].find((s) => !s.querySelector("span") && /\d/.test(s.textContent ?? ""));
  return textoParaCentavos(alvo?.textContent?.trim());
}

const SEL_LINHA = ".market_listing_row[id^='mylisting_']";
const linkDaLinha = (row: Element | null) => lerLink(row?.querySelector("a.market_listing_item_name_link, .market_listing_item_name a")?.getAttribute("href") ?? null);

export interface LinhaLida {
  /** appid:nome do item; null se a linha não tem o link do item */
  chave: string | null;
  preco: number;
  /** o que o vendedor recebe (a linha em parênteses do PRICE) */
  liquido: number | null;
}

/** Todas as linhas de anúncio de um documento de /market/mylistings, para somar. */
export function lerLinhasTotais(doc: Document): LinhaLida[] {
  const saida: LinhaLida[] = [];
  for (const row of doc.querySelectorAll<HTMLElement>(SEL_LINHA)) {
    const preco = lerPreco(row);
    if (preco === null) continue;
    const titulos = row.querySelectorAll(".market_listing_my_price span[title]");
    const liquido = textoParaCentavos(titulos[1]?.textContent?.trim());
    const link = linkDaLinha(row);
    saida.push({ chave: link ? `${link.appid}:${link.nome}` : null, preco, liquido });
  }
  return saida;
}

/** appid:nome do anúncio `mylisting_<id>` num documento de /market/mylistings; null se não está nele. */
export function chaveDoAnuncio(doc: Document, listingId: string): string | null {
  if (!/^\d{1,25}$/.test(listingId)) return null;
  const link = linkDaLinha(doc.getElementById(`mylisting_${listingId}`));
  return link ? `${link.appid}:${link.nome}` : null;
}
