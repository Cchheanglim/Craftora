/**
 * What fills the frame behind a clip while it plays (Video → Background, "Behind the video"; `Clip.behind`), where its
 * own picture doesn't reach. The preview draws it in BehindPicture.tsx and the export in project.rs `behind_line`.
 */
import { showsPicture, type Behind, type Clip, type MediaItem, type Project } from "./model";

/**
 * A blurred one is made this many pixels wide, in the frame's shape, then stretched over the frame; its blur at 100 (a
 * Gaussian's sigma) is this share of the frame's width. project.rs has the same two numbers.
 */
export const BEHIND_WIDTH = 240;
export const BEHIND_BLUR = 0.05;
/** That small picture's height for a frame: even, as the export needs (project.rs `behind_height`). */
export const behindHeight = (frame: { width: number; height: number }) => Math.max(2, Math.round((BEHIND_WIDTH * frame.height) / frame.width / 2) * 2);

/** The picture behind a clip, when that's what it has and it's still in the project. */
export function behindPicture(p: Project, clip: Clip): MediaItem | undefined {
  const { behind } = clip;
  return behind?.kind === "picture" ? p.media.find((m) => m.id === behind.mediaId && m.source.image) : undefined;
}

/** What shows behind a clip: nothing in a split screen (the other boxes are there), nor once its picture is taken out of the project. */
export const behindOf = (p: Project, clip: Clip): Behind | undefined =>
  p.image || clip.cell || !showsPicture(p, clip) || (clip.behind?.kind === "picture" && !behindPicture(p, clip)) ? undefined : clip.behind;

/** "Use on all videos": every other video and photo gets what's behind clip `clipId` (or nothing). The same project when they all have it. */
export function behindAll(p: Project, clipId: string): Project {
  const from = p.clips.find((c) => c.id === clipId);
  if (!from) return p;
  const behind = behindOf(p, from);
  const other = (c: Clip) => showsPicture(p, c) && !c.cell && JSON.stringify(behindOf(p, c)) !== JSON.stringify(behind);
  return p.clips.some(other) ? { ...p, clips: p.clips.map((c) => (other(c) ? { ...c, behind } : c)) } : p;
}
