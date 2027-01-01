# Curated starter registry (`public/bcrs-products.json`)

The app ships a curated starter list of BCRS-eligible beverage containers so a
fresh install can confirm barcodes without the user importing anything. This
document records where every entry came from, how it was checked, and what was
deliberately left out.

- **File:** `public/bcrs-products.json` (registry `version: 3`, **46 entries**)
- **Loaded:** automatically by `syncEligibilityRegistry()` on first load
  (`GET /bcrs-products.json`); tests in
  `src/lib/eligibility/shipped-registry.test.ts` cover the fresh-install path
- **Source:** NTUC FairPrice (`fairprice.com.sg`) product pages, one per entry
- **Date checked:** 2027-01-01 (SGT)
- **Not:** an official BCRS or NEA registry. Barcodes that are not on this list
  return `uncertain` with the "check the SG Return Deposit Mark" guidance —
  never `not_eligible`.
- **No barcode was invented or guessed.** Every barcode is the one shown on the
  linked retailer product page, and passes the GTIN check-digit test.

## What each entry records

| Field | Source on the FairPrice product page |
|---|---|
| `barcode` | The product's `barcodes[]` value (EAN-13), check digit verified |
| `productName` | Product `name` (the `[BCRS]` prefix removed) + unit size |
| `producer` | Product `brand.name` (brand styling normalised: 7UP, F&N, A&W, 100PLUS, H-Two-O, Fuze Tea, Minute Maid, Yeo's) |
| `volumeMl` | `metaData.DisplayUnit` (`500ml` → 500, `1.5L` → 1500, `1.89L` → 1890) |
| `hasDepositMark` | `true` — the page marks the item `isBCRS: true` with a `bcrsFee` of `+$0.10 deposit` and a linked deposit SKU; the SG Return Deposit Mark has been mandatory on every regulated container since 1 Oct 2026 |
| `material` | `pet` where the page names PET (`metaData.Pack Type` = `Plastic Bottle` **and** `SAP Product Name` contains `PET`; or the product name itself names PET); `other_plastic` where the page says only `Pack Type: Plastic Bottle`. Both are BCRS-covered plastics, so eligibility does not depend on the resin; no resin is guessed |
| `sourceUrl` | The product page URL that was read |
| `checkedAt` | `2027-01-01` — the date the page was checked |

BCRS eligibility rules applied: plastic (PET, PP, HDPE, LDPE and other plastics)
and metal (aluminium, steel) containers of 150–3000 ml are covered; glass,
cartons and pouches are not. Every selected entry is a single plastic bottle in
the 500 ml–1.5 L range, so material and size are covered and the 10¢ deposit
applies.

## Inclusion rules

An entry was included only when **all** of these held on the product page:

1. `isBCRS: true` and `bcrsFee` = `+$0.10 deposit` for one container.
2. Exactly one barcode, 13 digits (EAN-13), GTIN check digit valid.
3. Single container — not a multipack or case (the unit is a single bottle, and
   the deposit is charged once, not once per container).
4. Unit volume parsed from `DisplayUnit` is within 150–3000 ml.
5. The page states the pack material: `Pack Type: Plastic Bottle` or PET named
   in the product name (`SAP Product Name` / product name).
6. The GTIN is not already on the list (duplicates were dropped).

## What was left out, and why

**168 FairPrice product pages were checked on 2027-01-01.** 46 met every rule.
The other 122 were excluded:

| Excluded because | Count | Examples |
|---|---|---|
| The page does not state the pack material (no `Pack Type`, no PET in the name) | 61 | Sprite Zero Sugar 1.5L, Ice Mountain 1.5L water, Gatorade 515ml, Snapple 473ml, Sunkist 1.89L, Ribena cordial, Nescafé espresso concentrate, Oatside 240ml, 100PLUS Pro 500ml, Pokka zero-sugar teas, Allswell 1L, Homegrown juice 1L, San Pellegrino 1L (four barcodes on one page) |
| Multipack or case (the barcode belongs to the pack, not one container; deposit is charged per container) | 45 | 100PLUS 24 x 500 ml, Coca-Cola 24 x 320 ml, Evian 24 x 500 ml, Fuze Tea 12 x 1.5 L |
| Not BCRS-flagged (`isBCRS` false — snack bars and other non-beverages found in search) | 10 | — |
| Cans: the page says only `Pack Type: Can`, not aluminium vs steel | 6 | Heineken 490ml, Guinness 500ml, Monster 355ml, Carlsberg 500ml |

Also left out by rule: any page showing several barcodes for one product (San
Pellegrino 1L), and one 2 L milk `Packet` (pack type is not a covered material).

This means the starter list has **no plain bottled water and no cans**. Those
are the honest gaps: the retailer pages we can reach do not name the material
(aluminium vs steel for cans; no PET wording for single water bottles), and we
do not guess. Barcodes for those products return `uncertain` and the user is
pointed at the Deposit Mark, which is the intended behaviour.

## How to refresh or extend the list

1. Read the product page on `fairprice.com.sg`; the embedded product data has
   `barcodes`, `name`, `brand.name`, `metaData.DisplayUnit`, `metaData.isBCRS`,
   `metaData.Pack Type`, `metaData.SAP Product Name` and the page's `bcrsFee`.
2. Apply the inclusion rules above; never add a barcode that is not printed on a
   public source page.
3. Add the row with its `sourceUrl` and `checkedAt`.
4. Bump `version` if the list changes (a device replaces its cached copy when
   the server version is equal or higher; a lower version is never applied).
5. Run `npm test` — `shipped-registry.test.ts` asserts every row validates,
   carries a source URL and checked date, confirms `eligible`, and that
   off-list barcodes stay `uncertain`.

## The 46 entries

| Barcode (EAN-13) | Product | Producer | Material | Volume (ml) | Source | Checked |
|---|---|---|---|---|---|---|
| 8888200716103 | 100PLUS Isotonic Bottle Drink - Active (Non-Carbonated) 500ml | 100PLUS | other_plastic | 500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-100-plus-isotonic-bottle-drink-active-non-carbonated-500ml-13281190) | 2027-01-01 |
| 8888200716080 | 100PLUS Isotonic Bottle Drink - Active 1.5L | 100PLUS | other_plastic | 1500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-100-plus-isotonic-bottle-drink-active-1-5l-13281158) | 2027-01-01 |
| 8888200716400 | 100PLUS Isotonic Bottle Drink - Lemon Lime 1.5L | 100PLUS | pet | 1500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-100-plus-isotonic-bottle-drink-lemon-lime-1-5l-13281041) | 2027-01-01 |
| 8888200716387 | 100PLUS Isotonic Bottle Drink - Lemon Lime 500ml | 100PLUS | pet | 500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-100-plus-isotonic-bottle-drink-lemon-lime-500ml-13281027) | 2027-01-01 |
| 8888200716226 | 100PLUS Isotonic Bottle Drink - Original 1.5L | 100PLUS | pet | 1500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-100-plus-isotonic-bottle-drink-original-1-5l-13281695) | 2027-01-01 |
| 8888200716202 | 100PLUS Isotonic Bottle Drink - Original 500ml | 100PLUS | pet | 500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-100-plus-isotonic-bottle-drink-original-500ml-13281699) | 2027-01-01 |
| 8888200716325 | 100PLUS Isotonic Bottle Drink - Zero 1.5L | 100PLUS | other_plastic | 1500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-100-plus-isotonic-bottle-drink-zero-1-5l-13281394) | 2027-01-01 |
| 8888200716301 | 100PLUS Zero Sugar Bottle Drink - Original 500ml | 100PLUS | other_plastic | 500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-100-plus-zero-sugar-bottle-drink-original-500ml-13281349) | 2027-01-01 |
| 9556404128105 | 7UP Bottle Drink 1.5L | 7UP | pet | 1500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/7up-bottle-drink-1-5l-13287378) | 2027-01-01 |
| 9551022470285 | A&W Bottle Drink - Sarsaparilla Root Beer 1.5L | A&W | other_plastic | 1500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-a-w-bottle-drink-sarsaparilla-root-beer-1-5l-13281002) | 2027-01-01 |
| 9551022471190 | Authentic Tea House Ayataka No Sugar Japanese Green Tea 1.5L | Authentic Tea House | pet | 1500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-authentic-tea-house-ayataka-no-sugar-japanese-green-tea-1-5l-13281261) | 2027-01-01 |
| 9551022471213 | Authentic Tea House Da Hong Pao No Sugar Oolong Tea 1.5L | Authentic Tea House | other_plastic | 1500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-authentic-tea-house-da-hong-pao-no-sugar-oolong-tea-1-5l-13281397) | 2027-01-01 |
| 9551022470612 | Coca-Cola Bottle Drink - Zero Sugar 1.5L | Coca-Cola | pet | 1500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-coca-cola-bottle-drink-zero-sugar-1-5l-13281057) | 2027-01-01 |
| 9551022470636 | Coca-Cola Original Taste - Less Sugar 1.5L | Coca-Cola | other_plastic | 1500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-coca-cola-original-taste-less-sugar-1-5l-13281385) | 2027-01-01 |
| 9551022470698 | Coca-Cola Original Taste - Less Sugar 500ml | Coca-Cola | other_plastic | 500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-coca-cola-original-taste-less-sugar-500ml-13281706) | 2027-01-01 |
| 8888200713386 | F&N Flavoured Bottle Drink - Cool Ice Cream Soda 1.5L | F&N | pet | 1500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-f-n-flavoured-bottle-drink-cool-ice-cream-soda-1-5l-13281720) | 2027-01-01 |
| 8885022600023 | Farm Fresh Milk - Lactose Free 1L | Farm Fresh | other_plastic | 1000 | [fairprice.com.sg](https://www.fairprice.com.sg/product/farm-fresh-milk-lactose-free-1l-13287428) | 2027-01-01 |
| 9551022471374 | Fuze Tea Flavoured Green Tea Bottle Drink - Jasmine 1.5L | Fuze Tea | pet | 1500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-fuze-tea-flavoured-green-tea-bottle-drink-jasmine-1-5l-13281034) | 2027-01-01 |
| 9551022471398 | Fuze Tea Flavoured Green Tea Bottle Drink - Lemon 1.5L | Fuze Tea | other_plastic | 1500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-fuze-tea-flavoured-green-tea-bottle-drink-lemon-1-5l-13281099) | 2027-01-01 |
| 9551022471435 | Fuze Tea Flavoured Green Tea Bottle Drink - Mango 1.5L | Fuze Tea | other_plastic | 1500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-fuze-tea-flavoured-green-tea-bottle-drink-mango-1-5l-13281332) | 2027-01-01 |
| 9551022471459 | Fuze Tea Flavoured Tea Bottle Drink - Passionfruit 1.5L | Fuze Tea | other_plastic | 1500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-fuze-tea-flavoured-tea-bottle-drink-passionfruit-1-5l-13281102) | 2027-01-01 |
| 9551022471411 | Fuze Tea Flavoured White Tea Bottle Drink - Lychee 1.5L | Fuze Tea | other_plastic | 1500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-fuze-tea-flavoured-white-tea-bottle-drink-lychee-1-5l-13281458) | 2027-01-01 |
| 8888001743360 | H-TWO-O Isotonic Bottle Drink - Original 1.5L | H-TWO-O | pet | 1500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-h-two-o-isotonic-bottle-drink-original-1-5l-13281072) | 2027-01-01 |
| 8888001743247 | H-TWO-O Isotonic Bottle Drink - Sparkling 1.5L | H-TWO-O | pet | 1500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-h-two-o-isotonic-bottle-drink-sparkling-1-5l-13281032) | 2027-01-01 |
| 8888001743100 | Kickapoo Joy Bottle Drink 1.5L | Kickapoo | pet | 1500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-kickapoo-joy-bottle-drink-1-5l-13281406) | 2027-01-01 |
| 8888030318232 | Life Japanese Green Tea Bottle Drink - No Sugar 1L | Life | other_plastic | 1000 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-life-japanese-green-tea-bottle-drink-no-sugar-1l-13281420) | 2027-01-01 |
| 8888030318218 | Life Jasmine Green Tea Bottle Drink - Less Sugar 1L | Life | other_plastic | 1000 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-life-jasmine-green-tea-bottle-drink-less-sugar-1l-13281405) | 2027-01-01 |
| 8888030318256 | Life Lemon Tea Bottle Drink - Reduced Sugar 1L | Life | other_plastic | 1000 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-life-lemon-tea-bottle-drink-reduced-sugar-1l-13281423) | 2027-01-01 |
| 8888030318270 | Life Oolong Tea Bottle Drink - No Sugar 1L | Life | other_plastic | 1000 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-life-oolong-tea-bottle-drink-no-sugar-1l-13281424) | 2027-01-01 |
| 9551022470247 | Minute Maid Plus+ Fruit Drink - Orange 1.5L | Minute Maid | other_plastic | 1500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-minute-maid-plus-fruit-drink-orange-1-5l-13281377) | 2027-01-01 |
| 9551022470261 | Minute Maid Pulpy Bottle Juice Drink - Tropical 1.5L | Minute Maid | other_plastic | 1500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-minute-maid-pulpy-bottle-juice-drink-tropical-1-5l-13281376) | 2027-01-01 |
| 9556404127917 | Pepsi Bottle Drink - Zero Sugar 1.5L | Pepsi | pet | 1500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/pepsi-bottle-drink-zero-sugar-1-5l-13287385) | 2027-01-01 |
| 9556404127870 | Pepsi Bottle Drink 1.5L | Pepsi | pet | 1500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/pepsi-bottle-drink-1-5l-13287540) | 2027-01-01 |
| 8888196178831 | Pokka Bottle Drink - Ice Lemon Tea (Less Sugar) 1.5L | Pokka | pet | 1500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-pokka-bottle-drink-ice-lemon-tea-less-sugar-1-5l-13281404) | 2027-01-01 |
| 8888196170231 | Pokka Bottle Drink - Ice Lemon Tea 1.5L | Pokka | pet | 1500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-pokka-bottle-drink-ice-lemon-tea-1-5l-13280962) | 2027-01-01 |
| 8888196170637 | Pokka Bottle Drink - Ice Lemon Tea 500ml | Pokka | pet | 500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-pokka-bottle-drink-ice-lemon-tea-500ml-13280947) | 2027-01-01 |
| 8888196173447 | Pokka Bottle Drink - Jasmine Green Tea 1.5L | Pokka | pet | 1500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-pokka-bottle-drink-jasmine-green-tea-1-5l-13280982) | 2027-01-01 |
| 8888196173348 | Pokka Bottle Drink - Jasmine Green Tea 500ml | Pokka | pet | 500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-pokka-bottle-drink-jasmine-green-tea-500ml-13280981) | 2027-01-01 |
| 8888196170033 | Pokka Bottle Drink - Oolong Tea (No Sugar Added) 1.5L | Pokka | pet | 1500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-pokka-bottle-drink-oolong-tea-no-sugar-added-1-5l-13280945) | 2027-01-01 |
| 8888196172433 | Pokka Bottle Drink - Peach Tea 1.5L | Pokka | pet | 1500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-pokka-bottle-drink-peach-tea-1-5l-13280946) | 2027-01-01 |
| 8888196176530 | Pokka Premium Bottle Drink - Straight Red Tea 1.5L | Pokka | pet | 1500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-pokka-premium-bottle-drink-straight-red-tea-1-5l-13281154) | 2027-01-01 |
| 9551022471152 | Sprite Sparkling Lemon Lime Bottle Drink 1.5L | Sprite | pet | 1500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-sprite-sparkling-lemon-lime-bottle-drink-1-5l-13281694) | 2027-01-01 |
| 9551022471275 | Sprite Sparkling Lemon Lime Bottle Drink 500ml | Sprite | pet | 500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-sprite-sparkling-lemon-lime-bottle-drink-500ml-13281722) | 2027-01-01 |
| 8888001743407 | Yeo's Bottle Drink - Chrysanthemum Tea 1.5L | Yeo's | pet | 1500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-yeo-s-bottle-drink-chrysanthemum-tea-1-5l-13281087) | 2027-01-01 |
| 8888001743421 | Yeo's Bottle Drink - First Harvest Green Tea No Sugar 1.5L | Yeo's | pet | 1500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-yeo-s-bottle-drink-first-harvest-green-tea-no-sugar-1-5l-13281653) | 2027-01-01 |
| 8888001743384 | Yeo's Bottle Drink - Longan Red Date 1.5L | Yeo's | pet | 1500 | [fairprice.com.sg](https://www.fairprice.com.sg/product/bcrs-yeo-s-bottle-drink-longan-red-date-1-5l-13280836) | 2027-01-01 |

## Limits

- Retailer pages change. A row's `checkedAt` says when its page said
  `isBCRS: true` with a `+$0.10` deposit; re-check before widening the list.
- `hasDepositMark` is recorded from the retailer's BCRS flag and the 1 Oct 2026
  mandatory-mark rule, not from inspecting the physical container (the SG
  Return mark detector's measured accuracy is documented in
  `docs/DEPOSIT-MARK-ACCURACY.md`).
- The list is a starter, not a register of every BCRS product. A barcode outside
  it returns `uncertain`, which is the honest answer when the device cannot
  confirm the container.
