import { afterEach, describe, expect, it } from "vitest";
import { definirIdioma } from "../core/i18n.ts";
import { lerLinhasTotais } from "./mercado.ts";

afterEach(() => definirIdioma("pt"));

const linha = (id: string, nome: string, appid: string, preco: string, comLink = true): string => `
<div class="market_listing_row market_recent_listing_row listing_${id}" id="mylisting_${id}">
  <div class="market_listing_right_cell market_listing_edit_buttons actual_content"><a>Remove</a></div>
  <div class="market_listing_right_cell market_listing_my_price">
    <span class="market_table_value"><span class="market_listing_price"><span style="display: inline-block">
      <span title="This is the price the buyer pays.">${preco}</span><br>
      <span title="This is how much you will receive." style="color: #AFAFAF">(R$ 0,06)</span>
    </span></span></span>
  </div>
  <div class="market_listing_right_cell market_listing_listed_date can_combine">4 Aug</div>
  <div class="market_listing_item_name_block">
    <span id="mylisting_${id}_name" class="market_listing_item_name">${
      comLink ? `<a class="market_listing_item_name_link" href="https://steamcommunity.com/market/listings/${appid}/${encodeURIComponent(nome)}">${nome}</a>` : nome
    }</span><br><span class="market_listing_game_name">Counter-Strike 2</span>
  </div>
</div>`;

const pagina = (): string => `
<div class="market_content_block my_listing_section market_home_listing_table">
  <div class="market_listing_table_header">
    <span class="market_listing_right_cell market_listing_edit_buttons"></span>
    <span class="market_listing_right_cell market_listing_my_price">PRICE</span>
    <span class="market_listing_right_cell market_listing_listed_date">LISTED ON</span>
    <span class="market_listing_item_name_block">NAME</span>
  </div>
  ${linha("1", "Sticker | Snappi | Paris 2023", "730", "R$ 0,27")}
  ${linha("2", "The Heavy", "753", "R$ 1.234,50")}
  ${linha("3", "Sem Link", "730", "R$ 5,00", false)}
</div>`;

describe("lerLinhasTotais (para somar todos os anúncios)", () => {
  it("lê preço, líquido (a segunda linha do PRICE) e a chave do item; linha sem link entra com chave null", () => {
    document.body.innerHTML = pagina();
    const l = lerLinhasTotais(document);
    expect(l.map((x) => [x.chave, x.preco, x.liquido])).toEqual([
      ["730:Sticker | Snappi | Paris 2023", 27, 6],
      ["753:The Heavy", 123450, 6],
      [null, 500, 6],
    ]);
  });
  it("funciona em um documento solto (HTML de outras páginas da Steam)", () => {
    const outro = new DOMParser().parseFromString(pagina(), "text/html");
    expect(lerLinhasTotais(outro)).toHaveLength(3);
  });
});

describe("chaveDoAnuncio (relistar confere o anúncio em /market/mylistings)", () => {
  it("acha appid:nome pelo id da linha; id ausente = null", async () => {
    const { chaveDoAnuncio } = await import("./mercado.ts");
    const doc = new DOMParser().parseFromString(linha("77", "AWP | X (Field-Tested)", "730", "R$ 1,00") + linha("78", "Outro", "730", "R$ 1,00"), "text/html");
    expect(chaveDoAnuncio(doc, "77")).toBe("730:AWP | X (Field-Tested)");
    expect(chaveDoAnuncio(doc, "79")).toBeNull();
  });
  it("id fora do formato não vira seletor", async () => {
    const { chaveDoAnuncio } = await import("./mercado.ts");
    const doc = new DOMParser().parseFromString(linha("77", "X", "730", "R$ 1,00"), "text/html");
    expect(chaveDoAnuncio(doc, "77'],*")).toBeNull();
  });
});
