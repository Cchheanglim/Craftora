// Follows a thing off the page's thread (lib/follow.ts), so the window keeps answering: `box` starts anew in the first picture.
import { Follower, type Box } from "../project/follow";

export interface FollowJob {
  id: number;
  width: number;
  height: number;
  /** Grey pictures one after another, one byte a pixel; `backwards`: from the last to the first. */
  pictures: Uint8Array;
  backwards: boolean;
  /** Where the thing is in the first picture looked at, in pixels; goes on from the last job without. */
  box?: Box;
}

let follower: Follower | undefined;

self.onmessage = (e: MessageEvent<FollowJob>) => {
  const { id, width, height, pictures, backwards, box } = e.data;
  try {
    const size = width * height;
    const boxes = Array.from({ length: Math.floor(pictures.length / size) }, (_, i, n = Math.floor(pictures.length / size)) => {
      const at = backwards ? n - 1 - i : i;
      const picture = { width, height, data: pictures.subarray(at * size, (at + 1) * size) };
      if (box && i === 0) {
        follower = new Follower(picture, box);
        return box;
      }
      return follower!.next(picture);
    });
    self.postMessage({ id, boxes });
  } catch (err) {
    self.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
