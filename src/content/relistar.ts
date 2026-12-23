/** Relistar: tira o anúncio e lista o mesmo item de novo pelo preço sugerido pelo perfil. */
import { tx } from "../core/i18n.ts";
import { motivoParaNaoListar, type FontePreco } from "../core/sugestao.ts";
import { liquido as liquidoDe } from "../core/taxas.ts";
import type { Ativo, RegraTaxa } from "../core/tipos.ts";
import type { ResultadoVenda } from "../steam/cliente.ts";
import { reais } from "../core/total.ts";

export interface DepsRelistar {
  regra: RegraTaxa;
  /** trava de preço ligada (padrão); o usuário pode desligar no menu do inventário */
  travar: boolean;
  /** menor anúncio atual do item na Steam (centavos) ou null */
  menorAnuncio(): Promise<number | null>;
  remover(listingId: string): Promise<void>;
  inventario(): Promise<Ativo[]>;
  vender(ativo: Ativo, liquidoCentavos: number): Promise<ResultadoVenda>;
  esperar(ms: number): Promise<void>;
  /** chave appid:nome do anúncio ativo com esse id ou null se ele não existe mais; lança se a leitura falhar */
  anuncio(listingId: string): Promise<string | null>;
  /** anota o item que está fora do anúncio (sobrevive a recarregar a página) */
  guardar(p: Pendencia): Promise<void>;
  esquecer(listingId: string): Promise<void>;
}

export interface PedidoRelistar {
  listingId: string;
  appid: string;
  nome: string;
  /** preço sugerido que o comprador paga (centavos) */
  preco: number;
  fonte: FontePreco;
  /** preço atual deste anúncio (o comprador paga, centavos): se for o menor anúncio da Steam, ele não serve de referência */
  meuPreco?: number | null;
  /** preço do perfil rápido (≈ mediana das vendas recentes da Steam, centavos): referência da trava quando o menor anúncio é o próprio */
  mediana?: number | null;
}

/** Relistagem começada e não terminada: o que é preciso para tentar de novo sem listar outra coisa nem em dobro. */
export interface Pendencia extends PedidoRelistar {
  /** cópias do mesmo item que já estavam no inventário antes de remover (nunca são listadas) */
  antes: string[];
  /** o anúncio antigo já foi visto fora da lista */
  sumiu: boolean;
  /** cópia que voltou do anúncio, quando já achada: a nova tentativa só mexe nela */
  assetid?: string;
  /** por que parou; vazio = a página fechou no meio */
  motivo?: string;
}

export type ResultadoRelistar = { ok: true; precisaConfirmar: boolean } | { ok: false; motivo: string; removido?: boolean };

const TENTATIVAS_INVENTARIO = 5;
const ESPERA_MS = 1500;
const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const mesmoItem = (p: PedidoRelistar) => (a: Ativo) => a.market_hash_name === p.nome && String(a.appid) === p.appid;

/** Trava de preço e líquido do vendedor; lança se a Steam não deixar conferir o mercado. */
async function conferirPreco(d: DepsRelistar, p: PedidoRelistar): Promise<{ liquido: number } | { motivo: string }> {
  let menor = await d.menorAnuncio();
  // o menor anúncio pode ser este mesmo (anunciado barato demais): aí compara com a mediana das vendas da Steam
  // (sem mediana, mantém o menor anúncio: nunca fica sem referência). Empate com outro vendedor no mesmo preço
  // também cai aqui; a mediana segue sendo uma referência real do mercado.
  if (menor !== null && p.meuPreco != null && menor === p.meuPreco && p.mediana != null) menor = p.mediana;
  const motivo = motivoParaNaoListar(p.preco, menor, p.fonte, d.travar);
  if (motivo) return { motivo: `${motivo}${menor !== null ? ` (${tx().menorAnuncio(reais(menor))})` : ""}` };
  const liquido = liquidoDe(p.preco, d.regra);
  if (!Number.isSafeInteger(liquido) || liquido < 1) return { motivo: tx().precoInvalido };
  return { liquido };
}

/** falha ao anotar não pode interromper a venda */
const anotar = (d: DepsRelistar, p: Pendencia) => d.guardar({ ...p }).catch(() => undefined);
const esquecer = (d: DepsRelistar, id: string) => d.esquecer(id).catch(() => undefined);

async function parar(d: DepsRelistar, p: Pendencia, motivo: string): Promise<ResultadoRelistar> {
  await anotar(d, { ...p, motivo });
  return { ok: false, motivo, removido: true };
}

async function listar(d: DepsRelistar, p: Pendencia, item: Ativo, liquido: number): Promise<ResultadoRelistar> {
  p.assetid = item.assetid;
  await anotar(d, p); // antes de vender: se a página fechar aqui, a nova tentativa usa esta mesma cópia
  try {
    const r = await d.vender(item, liquido);
    if (!r.ok) return await parar(d, p, tx().relistarRecusado(r.motivo));
    await esquecer(d, p.listingId);
    return { ok: true, precisaConfirmar: r.precisaConfirmar };
  } catch (e) {
    return await parar(d, p, tx().relistarRecusado(msg(e)));
  }
}

/**
 * Ordem pensada para não perder nada: primeiro confere o mercado (nada mudou se falhar), depois remove,
 * depois acha o item de volta no inventário e lista. Se algo falha depois de remover, o item está no inventário
 * e fica anotado como pendência.
 */
export async function relistarAnuncio(d: DepsRelistar, pedido: PedidoRelistar): Promise<ResultadoRelistar> {
  const falha = (m: string): ResultadoRelistar => ({ ok: false, motivo: tx().relistarFalha(m) });
  let liquido: number;
  try {
    const c = await conferirPreco(d, pedido);
    if ("motivo" in c) return falha(c.motivo);
    liquido = c.liquido;
  } catch (e) {
    return falha(msg(e));
  }
  // O anúncio tem de existir e ser deste item (id e nome vêm do DOM da página, que pode estar desalinhado).
  const chave = `${pedido.appid}:${pedido.nome}`;
  try {
    if ((await d.anuncio(pedido.listingId)) !== chave) return falha(tx().relistarNaoConfere);
  } catch (e) {
    return falha(msg(e));
  }
  // Cópias do mesmo item que já estavam no inventário: nunca são listadas (só a que voltar do anúncio removido).
  // Isso também cobre a remoção que a Steam aceita sem efeito (anúncio já vendido): nada novo volta, nada é listado.
  let antes: Set<string>;
  try {
    antes = new Set((await d.inventario()).filter(mesmoItem(pedido)).map((a) => a.assetid));
  } catch (e) {
    return falha(msg(e));
  }
  const p: Pendencia = { ...pedido, antes: [...antes], sumiu: false };
  await anotar(d, p);
  try {
    await d.remover(p.listingId);
  } catch (e) {
    // erro (ex.: tempo esgotado) não garante que nada foi removido: só esquece se o anúncio continua lá
    const ainda = await d.anuncio(p.listingId).catch(() => undefined);
    if (ainda === chave) {
      await esquecer(d, p.listingId);
      return falha(msg(e));
    }
    return parar(d, { ...p, sumiu: ainda === null }, tx().relistarSemLeitura);
  }
  let item: Ativo | undefined;
  /** alguma releitura dos anúncios respondeu (falha de leitura não é o mesmo que "continua lá" nem que "sumiu") */
  let leu = false;
  for (let i = 0; i < TENTATIVAS_INVENTARIO && !item; i++) {
    await d.esperar(ESPERA_MS);
    try {
      // só depois que o anúncio sumiu: uma cópia nova antes disso não veio dele (troca, compra, outra aba)
      if (!p.sumiu) {
        const atual = await d.anuncio(p.listingId);
        leu = true;
        if (atual !== null) continue;
      }
      p.sumiu = true;
      item = (await d.inventario()).find((a) => a.marketable && mesmoItem(p)(a) && !antes.has(a.assetid));
    } catch {
      /* 429/erro numa tentativa: tenta de novo na próxima */
    }
  }
  if (item) return listar(d, p, item, liquido);
  // anúncio saiu mas a cópia não voltou a tempo: fica pendente. Se não saiu, nada mudou.
  if (p.sumiu) return parar(d, p, tx().relistarSemItem);
  if (!leu) {
    await anotar(d, { ...p, motivo: tx().relistarSemLeitura });
    return { ok: false, motivo: tx().relistarSemLeitura };
  }
  await esquecer(d, p.listingId);
  return { ok: false, motivo: tx().relistarSemItem };
}

/**
 * Nova tentativa de uma pendência. Só lista a cópia que voltou daquele anúncio: a mesma assetid já anotada (a Steam
 * não anuncia duas vezes a mesma) ou, sem ela, a única cópia nova no inventário.
 */
export async function retomarRelistagem(d: DepsRelistar, pendencia: Pendencia): Promise<ResultadoRelistar> {
  const p: Pendencia = { ...pendencia };
  const falha = (m: string): ResultadoRelistar => ({ ok: false, motivo: m, removido: p.sumiu });
  try {
    if (!p.sumiu) {
      if ((await d.anuncio(p.listingId)) !== null) {
        return falha(tx().foraContinuaAtivo); // a caixa fica, com este aviso, até o usuário dispensar
      }
      p.sumiu = true;
      await anotar(d, p);
    }
    const inventario = await d.inventario();
    let item: Ativo | undefined;
    if (p.assetid) {
      item = inventario.find((a) => a.assetid === p.assetid && a.marketable);
      if (!item) return falha(tx().foraNaoEsta);
    } else {
      const novas = inventario.filter((a) => a.marketable && mesmoItem(p)(a) && !p.antes.includes(a.assetid));
      if (novas.length > 1) return falha(tx().foraVarias);
      item = novas[0];
      if (!item) return falha(tx().relistarSemItem);
    }
    const c = await conferirPreco(d, p);
    if ("motivo" in c) return falha(tx().relistarFalha(c.motivo));
    return await listar(d, p, item, c.liquido);
  } catch (e) {
    return falha(tx().relistarFalha(msg(e)));
  }
}
