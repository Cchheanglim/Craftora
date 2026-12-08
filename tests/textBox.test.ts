import { expect, test } from "bun:test";
import { caretAmong, wrapWords } from "../src/project/model";

// Every letter 10 wide (a space too), so a line's width is 10 per character.
const measure = (run: string) => run.length * 10;

test("a text box fills each line with whole words, up to its width", () => {
  expect(wrapWords("Big summer sale today", 110, measure)).toBe("Big summer\nsale today");
  expect(wrapWords("Big summer sale today", 1000, measure)).toBe("Big summer sale today");
});

test("Enters stay; a word longer than the box keeps its own line whole", () => {
  expect(wrapWords("One\nTwo three", 60, measure)).toBe("One\nTwo\nthree");
  expect(wrapWords("Supercalifragilistic is long", 80, measure)).toBe("Supercalifragilistic\nis long");
});

test("the cursor in what's typed finds its letter in the drawn lines (for a bent text's pieces)", () => {
  // The wrapping turned the space into a line break: the cursor after "Big" is at that line's end.
  expect(caretAmong("Big sale", "Big\nsale", 3)).toEqual({ before: 3, lineEnd: true });
  // After the space: before "sale"'s first letter, 3 letters drawn before it.
  expect(caretAmong("Big sale", "Big\nsale", 4)).toEqual({ before: 3, lineEnd: false });
  expect(caretAmong("Big sale", "Big\nsale", 8)).toEqual({ before: 7, lineEnd: true });
  expect(caretAmong("Big sale", "Big sale", 0)).toEqual({ before: 0, lineEnd: false });
  // A space kept on its line counts as a drawn letter.
  expect(caretAmong("a b", "a b", 2)).toEqual({ before: 2, lineEnd: false });
});
