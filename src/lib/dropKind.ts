/** Dropped files that aren't media, told by their names (engine.ts has the media ones; this one loads in the tests). */
export const isLutFile = (path: string) => /\.cube$/i.test(path);
export const isCaptionFile = (path: string) => /\.(srt|vtt|lrc)$/i.test(path);
