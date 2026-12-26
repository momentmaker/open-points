import { type Dataset } from "../../../src/state.js";
import { type AliasEntry, type AliasIndex } from "../lib/palette.js";
import { type EntityBasics } from "./entity.js";
/** A page can be jumped to by its name and by names, codes and ids recorded for it. A card also jumps by its recorded name without a trailing "Rewards Credit Card", "Credit Card" or "Card", when that short name has two or more words, isn't only generic words, belongs to no other page and isn't the start of a non-card page's name ("IHG One" starts the IHG One Rewards program); nothing else is invented. A card's id only counts with its issuer ("amex platinum", not "platinum"), and chart ids are left out because they repeat their program's. */
export declare function searchEntries(dataset: Dataset, today: string, pages: EntityBasics[]): AliasEntry[];
export declare function siteAliasIndex(dataset: Dataset, today: string): AliasIndex;
