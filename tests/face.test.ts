import { expect, test } from "bun:test";

// The face finder's library reports its use to Google; lib/face.ts refuses that address. An update that reports elsewhere fails here.
test("nothing the face finder's library sends gets out", async () => {
  const library = await Bun.file("node_modules/@mediapipe/tasks-vision/vision_bundle.mjs").text();
  const refused = (await Bun.file("src/lib/face.ts").text()).match(/USAGE_REPORTS = "([^"]+)"/)![1];
  const sendsTo = [...library.matchAll(/url:"(https:\/\/[^"]+)"/g)].map((m) => m[1]);
  expect(sendsTo.length).toBeGreaterThan(0);
  expect(sendsTo.filter((url) => !url.startsWith(refused))).toEqual([]);
});
