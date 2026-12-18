import { describe, expect, it } from "vitest";
import type { Anuncio } from "../steam/cliente.ts";
import { chaveDoAnuncio, lerLink, linhasParaSomar } from "./mercado.ts";

const anuncio = (listingId: string, nome: string | null, preco: number | null): Anuncio => ({
  listingId, appid: "730", contextid: "2", assetid: "1", nome, preco, liquido: preco === null ? null : preco - 2,
});

describe("anúncios do Mercado", () => {
  it("soma só os que têm preço; sem nome entra com chave null", () => {
    expect(linhasParaSomar([anuncio("1", "AWP | X", 27), anuncio("2", null, 500), anuncio("3", "Y", null)])).toEqual([
      { chave: "730:AWP | X", preco: 27, liquido: 25 },
      { chave: null, preco: 500, liquido: 498 },
    ]);
  });
  it("chaveDoAnuncio acha appid:nome pelo id; id ausente = null", () => {
    const l = [anuncio("77", "AWP | X (Field-Tested)", 100)];
    expect(chaveDoAnuncio(l, "77")).toBe("730:AWP | X (Field-Tested)");
    expect(chaveDoAnuncio(l, "79")).toBeNull();
  });
  it("lerLink só aceita link de item da Steam", () => {
    expect(lerLink("https://steamcommunity.com/market/listings/753/1-Nome%20X")).toEqual({ appid: "753", nome: "1-Nome X" });
    expect(lerLink("https://exemplo.com/market/listings/753/x")).toBeNull();
    expect(lerLink(null)).toBeNull();
  });
});
