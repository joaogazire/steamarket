import { describe, expect, it, vi } from "vitest";
import { REGRA_PADRAO, type Ativo } from "../core/tipos.ts";
import { tx } from "../core/i18n.ts";
import { relistarAnuncio, retomarRelistagem, type DepsRelistar, type Pendencia } from "./relistar.ts";
import { vender } from "../steam/cliente.ts";

const ativo = (id: string, nome = "Item X", marketable = true): Ativo => ({ assetid: id, appid: 730, contextid: "2", market_hash_name: nome, marketable });

function deps(sobre: Partial<DepsRelistar> = {}): DepsRelistar & { chamadas: string[]; anotadas: Map<string, Pendencia> } {
  const chamadas: string[] = [];
  const anotadas = new Map<string, Pendencia>();
  const d: DepsRelistar = {
    guardar: async (p) => void anotadas.set(p.listingId, p),
    esquecer: async (id) => void anotadas.delete(id),
    regra: REGRA_PADRAO,
    travar: true,
    menorAnuncio: vi.fn(async () => (chamadas.push("menor"), 100)),
    remover: vi.fn(async () => void chamadas.push("remover")),
    // 1ª leitura (antes de remover): sem a cópia anunciada; depois ela volta como assetid novo
    inventario: vi.fn(async () => (chamadas.push("inventario"), chamadas.filter((c) => c === "inventario").length === 1 ? [ativo("9", "Outro")] : [ativo("9", "Outro"), ativo("42")])),
    vender: vi.fn(async () => (chamadas.push("vender"), { ok: true as const, precisaConfirmar: false })),
    esperar: vi.fn(async () => undefined),
    // o anúncio existe e é deste item antes de remover; depois some
    anuncio: vi.fn(async () => (chamadas.push("anuncio"), chamadas.includes("remover") ? null : "730:Item X")),
    ...sobre,
  };
  return Object.assign(d, { chamadas, anotadas });
}
const pedido = { listingId: "555", appid: "730", nome: "Item X", preco: 110, fonte: "steam" as const };

describe("relistarAnuncio", () => {
  it("confere o mercado, remove, acha o item no inventário e lista pelo líquido do preço sugerido", async () => {
    const d = deps();
    const r = await relistarAnuncio(d, pedido);
    expect(r).toEqual({ ok: true, precisaConfirmar: false });
    expect(d.chamadas).toEqual(["menor", "anuncio", "inventario", "remover", "anuncio", "inventario", "vender"]);
    expect(d.remover).toHaveBeenCalledWith("555");
    const [ativoVendido, liquido] = (d.vender as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(ativoVendido.assetid).toBe("42");
    expect(liquido).toBeGreaterThan(0);
    expect(liquido).toBeLessThan(110);
  });
  it("trava de preço barra ANTES de remover (o anúncio atual fica como está)", async () => {
    const d = deps({ menorAnuncio: vi.fn(async () => 20) }); // 110 > 2× 20
    const r = await relistarAnuncio(d, pedido);
    expect(r.ok).toBe(false);
    expect(d.remover).not.toHaveBeenCalled();
  });
  it("menor anúncio = o próprio anúncio: a trava compara com a mediana da Steam (subir o preço passa)", async () => {
    const d = deps({ menorAnuncio: vi.fn(async () => 20) }); // 20 é o próprio anúncio, barato demais
    const r = await relistarAnuncio(d, { ...pedido, meuPreco: 20, mediana: 100 });
    expect(r.ok).toBe(true);
    expect(d.remover).toHaveBeenCalled();
  });
  it("menor anúncio = o próprio anúncio e preço longe da mediana: barra antes de remover", async () => {
    const d = deps({ menorAnuncio: vi.fn(async () => 20) });
    const r = await relistarAnuncio(d, { ...pedido, meuPreco: 20, mediana: 30 }); // 110 > 2× 30
    expect(r.ok).toBe(false);
    expect(d.remover).not.toHaveBeenCalled();
  });
  it("menor anúncio = o próprio anúncio sem mediana: mantém o menor anúncio como referência", async () => {
    const d = deps({ menorAnuncio: vi.fn(async () => 20) });
    const r = await relistarAnuncio(d, { ...pedido, meuPreco: 20, mediana: null }); // 110 > 2× 20
    expect(r.ok).toBe(false);
    expect(d.remover).not.toHaveBeenCalled();
  });
  it("menor anúncio de outra pessoa (diferente do próprio) continua valendo", async () => {
    const d = deps({ menorAnuncio: vi.fn(async () => 20) });
    const r = await relistarAnuncio(d, { ...pedido, meuPreco: 25, mediana: 100 });
    expect(r.ok).toBe(false);
    expect(d.remover).not.toHaveBeenCalled();
  });
  it("trava desligada pelo usuário lista mesmo assim", async () => {
    const d = deps({ menorAnuncio: vi.fn(async () => 20), travar: false });
    expect((await relistarAnuncio(d, pedido)).ok).toBe(true);
    expect(d.remover).toHaveBeenCalled();
  });
  it("falha ao conferir o mercado: não remove", async () => {
    const d = deps({ menorAnuncio: vi.fn(async () => { throw new Error("rede"); }) });
    const r = await relistarAnuncio(d, pedido);
    expect(r.ok).toBe(false);
    expect(d.remover).not.toHaveBeenCalled();
  });
  it("falha ao remover: não tenta listar", async () => {
    const d = deps({ remover: vi.fn(async () => { throw new Error("400"); }) });
    const r = await relistarAnuncio(d, pedido);
    expect(r.ok).toBe(false);
    expect(d.vender).not.toHaveBeenCalled();
  });
  it("item demora a voltar ao inventário: tenta de novo algumas vezes", async () => {
    let n = 0;
    const d = deps({ inventario: vi.fn(async () => (++n < 4 ? [] : [ativo("42")])) });
    expect((await relistarAnuncio(d, pedido)).ok).toBe(true);
    expect(d.inventario).toHaveBeenCalledTimes(4); // 1 antes de remover + 3 depois
  });
  it("anúncio continua ativo e nada volta: não lista nada nem diz que removeu", async () => {
    const d = deps({ inventario: vi.fn(async () => []), anuncio: vi.fn(async () => "730:Item X") });
    const r = await relistarAnuncio(d, pedido);
    expect(r.ok).toBe(false);
    expect((r as { removido?: boolean }).removido).toBeFalsy();
    expect(d.vender).not.toHaveBeenCalled();
  });
  it("code-review: com outra cópia do mesmo item já no inventário, lista só a que voltou do anúncio", async () => {
    let n = 0;
    const d = deps({ inventario: vi.fn(async () => (++n === 1 ? [ativo("7")] : [ativo("7"), ativo("42")])) });
    expect((await relistarAnuncio(d, pedido)).ok).toBe(true);
    expect((d.vender as ReturnType<typeof vi.fn>).mock.calls[0]![0].assetid).toBe("42");
  });
  it("code-review: anúncio vendido antes do clique e outra cópia no inventário: não lista a outra cópia", async () => {
    const d = deps({ inventario: vi.fn(async () => [ativo("7")]) });
    const r = await relistarAnuncio(d, pedido);
    expect(r.ok).toBe(false);
    expect(d.vender).not.toHaveBeenCalled();
  });
  it("segurança: o anúncio da linha é de outro item (DOM desalinhado): não remove", async () => {
    const d = deps({ anuncio: vi.fn(async () => "730:Outro") });
    const r = await relistarAnuncio(d, pedido);
    expect(r.ok).toBe(false);
    expect(d.remover).not.toHaveBeenCalled();
  });
  it("segurança: anúncio já não existe (vendido): não remove nem lista", async () => {
    const d = deps({ anuncio: vi.fn(async () => null) });
    const r = await relistarAnuncio(d, pedido);
    expect(r.ok).toBe(false);
    expect(d.remover).not.toHaveBeenCalled();
    expect(d.vender).not.toHaveBeenCalled();
  });
  it("segurança: remoção aceita sem efeito (anúncio continua ativo) e outra cópia aparece: não lista", async () => {
    let n = 0;
    const d = deps({
      anuncio: vi.fn(async () => "730:Item X"),
      inventario: vi.fn(async () => (++n === 1 ? [] : [ativo("42")])),
    });
    const r = await relistarAnuncio(d, pedido);
    expect(r.ok).toBe(false);
    expect(d.vender).not.toHaveBeenCalled();
  });
  it("code-review: um 429 no inventário depois de remover não acaba com as tentativas", async () => {
    let n = 0;
    const d = deps({
      inventario: vi.fn(async () => {
        n++;
        if (n === 2) throw new Error("429");
        return n === 1 ? [] : [ativo("42")];
      }),
    });
    expect((await relistarAnuncio(d, pedido)).ok).toBe(true);
  });
  it("code-review: anúncio saiu mas o item não voltou a tempo: marca removido (a linha não parece ativa)", async () => {
    const d = deps({ inventario: vi.fn(async () => []) }); // anúncio some depois de remover (padrão), item não aparece
    const r = await relistarAnuncio(d, pedido);
    expect(r).toMatchObject({ ok: false, removido: true });
  });
  it("falha ao conferir os anúncios: não remove", async () => {
    const d = deps({ anuncio: vi.fn(async () => { throw new Error("429"); }) });
    expect((await relistarAnuncio(d, pedido)).ok).toBe(false);
    expect(d.remover).not.toHaveBeenCalled();
  });
  it("leitura dos anúncios falha depois de remover: não diz que vendeu nem que removeu, e não lista", async () => {
    let leituras = 0;
    const d = deps({ anuncio: vi.fn(async () => { if (++leituras > 1) throw new Error("404"); return "730:Item X"; }) });
    const r = await relistarAnuncio(d, pedido);
    expect(r).toEqual({ ok: false, motivo: tx().relistarSemLeitura });
    expect(d.vender).not.toHaveBeenCalled();
  });
  it("falha ao ler o inventário antes de remover: não remove", async () => {
    const d = deps({ inventario: vi.fn(async () => { throw new Error("429"); }) });
    const r = await relistarAnuncio(d, pedido);
    expect(r.ok).toBe(false);
    expect(d.remover).not.toHaveBeenCalled();
  });
  it("Steam recusa a nova listagem: devolve o motivo e marca removido", async () => {
    const d = deps({ vender: vi.fn(async () => ({ ok: false as const, motivo: "preço baixo" })) });
    const r = await relistarAnuncio(d, pedido);
    expect(r).toMatchObject({ ok: false, removido: true });
    expect((r as { motivo: string }).motivo).toContain("preço baixo");
  });
  it("ignora itens não vendáveis ou de outro nome", async () => {
    let n = 0;
    const d = deps({ inventario: vi.fn(async () => (++n === 1 ? [] : [ativo("1", "Item X", false), ativo("2", "Outro"), ativo("3")])) });
    await relistarAnuncio(d, pedido);
    expect((d.vender as ReturnType<typeof vi.fn>).mock.calls[0]![0].assetid).toBe("3");
  });
});

/** Banana (app 2923300): assetid de 18 dígitos; vende pelo `vender` de verdade, com a Steam simulada. */
const ID_BANANA = "619916869494130646";
const ID_NOVO = "619916869494139999";
const banana = (id: string): Ativo => ({ assetid: id, appid: 2923300, contextid: "2", market_hash_name: "Banana", marketable: true });
const pedidoBanana = { listingId: "9001", appid: "2923300", nome: "Banana", preco: 110, meuPreco: 17, fonte: "steam" as const };
const ctx = { sessionid: "abc", steamid: "76561198000000000" };

function depsBanana(steam: typeof fetch) {
  let leituras = 0;
  let removido = false;
  return deps({
    remover: vi.fn(async () => void (removido = true)),
    anuncio: vi.fn(async () => (removido ? null : "2923300:Banana")),
    inventario: vi.fn(async () => (++leituras === 1 ? [] : [banana(ID_NOVO)])),
    vender: (a, l) => vender(steam, ctx, a, l),
  });
}
const aceita = () => vi.fn(async (_u: unknown, _i?: RequestInit) => new Response('{"success":true}'));

describe("relistar com id longo (Banana)", () => {
  it("lista o item que voltou do anúncio", async () => {
    const steam = aceita();
    const d = depsBanana(steam as unknown as typeof fetch);
    expect(await relistarAnuncio(d, pedidoBanana)).toEqual({ ok: true, precisaConfirmar: false });
    expect(String(steam.mock.calls[0]![1]!.body)).toContain(`assetid=${ID_NOVO}`);
    expect(d.anotadas.size).toBe(0);
    expect(ID_BANANA.length).toBe(18);
  });
});

describe("pendência e nova tentativa", () => {
  it("anota antes de remover: se a página fechar no meio, o item não se perde", async () => {
    const d = deps();
    d.remover = vi.fn(async () => {
      expect(d.anotadas.get("555")).toMatchObject({ nome: "Item X", preco: 110, antes: [], sumiu: false });
    });
    await relistarAnuncio(d, pedido);
  });
  it("recusa da Steam fica anotada com item e preço antigo; tentar de novo lista a mesma cópia e apaga a anotação", async () => {
    let aceitar = false;
    const d = deps({ vender: vi.fn(async () => (aceitar ? { ok: true as const, precisaConfirmar: true } : { ok: false as const, motivo: "ocupada" })) });
    await relistarAnuncio(d, { ...pedido, meuPreco: 90, mediana: 100 });
    const p = d.anotadas.get("555")!;
    expect(p).toMatchObject({ nome: "Item X", meuPreco: 90, assetid: "42", sumiu: true });
    aceitar = true;
    expect(await retomarRelistagem(d, p)).toEqual({ ok: true, precisaConfirmar: true });
    expect(d.anotadas.size).toBe(0);
    expect((d.vender as ReturnType<typeof vi.fn>).mock.calls[1]![0].assetid).toBe("42");
    expect(d.remover).toHaveBeenCalledTimes(1);
  });
  const p = (sobre: Partial<Pendencia> = {}): Pendencia => ({ ...pedido, antes: ["7"], sumiu: true, ...sobre });
  it("a cópia já saiu do inventário (já anunciada): não vende outra igual", async () => {
    const d = deps({ inventario: vi.fn(async () => [ativo("43")]) });
    const r = await retomarRelistagem(d, p({ assetid: "42" }));
    expect(r).toMatchObject({ ok: false, motivo: tx().foraNaoEsta });
    expect(d.vender).not.toHaveBeenCalled();
  });
  it("sem a cópia anotada: ignora as que já existiam e lista só a única nova", async () => {
    const d = deps({ inventario: vi.fn(async () => [ativo("7"), ativo("42")]) });
    expect((await retomarRelistagem(d, p())).ok).toBe(true);
    expect((d.vender as ReturnType<typeof vi.fn>).mock.calls[0]![0].assetid).toBe("42");
  });
  it("duas cópias novas ou nenhuma: não adivinha", async () => {
    for (const inv of [[ativo("42"), ativo("43")], [ativo("7")]]) {
      const d = deps({ inventario: vi.fn(async () => inv) });
      expect((await retomarRelistagem(d, p())).ok).toBe(false);
      expect(d.vender).not.toHaveBeenCalled();
    }
  });
  it("anúncio continua ativo: não lista nada", async () => {
    const d = deps({ anuncio: vi.fn(async () => "730:Item X") });
    const r = await retomarRelistagem(d, p({ sumiu: false }));
    expect(r).toMatchObject({ ok: false, motivo: tx().foraContinuaAtivo });
    expect(d.vender).not.toHaveBeenCalled();
  });
  it("erro na remoção com o anúncio ainda lá: nada fica pendente; sem poder conferir: fica", async () => {
    const remover = vi.fn(async () => { throw new Error("tempo esgotado"); });
    const a = deps({ remover, anuncio: vi.fn(async () => "730:Item X") });
    await relistarAnuncio(a, pedido);
    expect(a.anotadas.size).toBe(0);
    let n = 0;
    const b = deps({ remover, anuncio: vi.fn(async () => { if (++n > 1) throw new Error("429"); return "730:Item X"; }) });
    expect(await relistarAnuncio(b, pedido)).toMatchObject({ ok: false, removido: true });
    expect(b.anotadas.get("555")).toMatchObject({ sumiu: false });
    expect(b.vender).not.toHaveBeenCalled();
  });
});
