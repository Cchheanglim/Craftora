import { expect, test } from "bun:test";

// engine.ts looks at `window` when it loads (desktop app or browser preview).
(globalThis as { window?: object }).window ??= {};
const { errorText, linkProblem, pageFirst, postTitle } = await import("../src/lib/engine");

test("errors read as sentences, never as programmer text", () => {
  expect(errorText("This link has expired.")).toBe("This link has expired.");
  expect(errorText(new Error("Couldn't open the project."))).toBe("Couldn't open the project.");
  const slip = errorText(new TypeError("Cannot read properties of undefined (reading 'invoke')"));
  expect(slip).toStartWith("Something went wrong inside Craftora");
});

test("a link that couldn't be read says what to do in plain words", () => {
  for (const raw of ["[twitter] 20: No video could be found in this tweet", "[instagram] abc: There is no video in this post", "[generic] abc: No video formats found!; please report this issue on https://made-up.example"]) {
    expect(linkProblem(raw).help).toBe("page");
    expect(linkProblem(raw).text).toStartWith("No video found at this link.");
  }
  for (const raw of ["[generic] Unsupported URL: https://made-up.example/", "[Douyin] 1: Fresh cookies (not necessarily logged in) are needed"])
    expect(linkProblem(new Error(raw))).toMatchObject({ help: "page", look: true });
  const login = "Use --cookies-from-browser or --cookies for the authentication. See https://made-up.example for how";
  // X: its page is looked at first, with the login if there is one.
  for (const raw of [`[twitter] 20: You are not authorized to view this protected tweet. ${login}`, `[twitter] 20: NSFW tweet requires authentication. ${login}`, "[twitter] 20: Twitter API says: Age-restricted adult content. To view this media, you'll need to log in to X"]) {
    expect(linkProblem(raw)).toMatchObject({ help: "login", look: true });
    expect(linkProblem(raw).text).toStartWith("X hides this post until you log in.");
  }
  expect(linkProblem("[twitter] 20: No video could be found in this tweet").look).toBe(true);
  for (const raw of [`[made:up] ab-1: ${login}`, `[Reddit] ab1: Account authentication is required. ${login}`])
    expect(linkProblem(raw)).toEqual({ text: "This website wants you to log in first.", help: "login" });
  expect(linkProblem("[youtube] abc: Video unavailable")).toEqual({ text: "Video unavailable" });
  expect(linkProblem("That doesn't look like a web link.")).toEqual({ text: "That doesn't look like a web link." });
});

test("websites yt-dlp doesn't know are asked on their page first", () => {
  for (const link of ["https://www.threads.com/@a/post/b", "https://threads.net/t/b", "https://v.douyin.com/a/", "https://www.iesdouyin.com/share/video/1", "https://www.kuaishou.com/short-video/a"]) expect(pageFirst(link)).toBe(true);
  for (const link of ["https://x.com/a/status/1", "https://notthreads.com/a", "https://made-up.example/?u=threads.com", "threads.com"]) expect(pageFirst(link)).toBe(false);
});

test("a post's page on X is named as its link would be", () => {
  expect(postTitle('Made Up on X: "Look at this https://t.co/abc123" / X')).toEqual({ title: "Made Up - Look at this", uploader: "Made Up" });
  expect(postTitle('(3) Made Up on X: "two\nlines" / X ')).toEqual({ title: "Made Up - two lines", uploader: "Made Up" });
  expect(postTitle('Made Up on X: "https://t.co/abc123" / X')).toEqual({ title: "Made Up", uploader: "Made Up" });
  expect(postTitle("A page somewhere else")).toBeUndefined();
});
