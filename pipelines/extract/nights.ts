const NUMBER_WORDS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const COUNTED = new RegExp(`(?:^|[^\\d.,-])(\\d+|${NUMBER_WORDS.join("|")})\\s*(?:×\\s*)?(?:[a-z]+\\s+){0,2}?free\\s+nights?`, "i");

// How many free nights a reward's wording describes: "4 free nights at any Category 1-4 Hyatt hotel" is 4,
// "Free Night Reward" is 1; null when it isn't a free night (a companion fare).
export function nightCount(text: string): number | null {
  const counted = COUNTED.exec(text);
  if (counted) {
    const word = counted[1].toLowerCase();
    return /^\d+$/.test(word) ? Number(word) : NUMBER_WORDS.indexOf(word) + 1;
  }
  return /free\s+night/i.test(text) ? 1 : null;
}
