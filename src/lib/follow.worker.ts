// Follows a thing off the page's thread (lib/follow.ts), so the window keeps answering: `box` starts anew in the first picture.
import { Follower, type Box, type Grey } from "../project/follow";

export interface FollowJob {
  id: number;
  width: number;
  height: number;
  /** Grey pictures one after another, one byte a pixel; `backwards`: from the last to the first. */
  pictures: Uint8Array;
  backwards: boolean;
  /** Where the thing is in the first picture, in pixels: starts there. */
  box?: Box;
  /** Starts again from that first picture, for the way back. */
  again?: boolean;
}

let follower: Follower | undefined;
let first: { picture: Grey; box: Box } | undefined;

self.onmessage = (e: MessageEvent<FollowJob>) => {
  const { id, width, height, pictures, backwards, box, again } = e.data;
  try {
    const size = width * height;
    const count = Math.floor(pictures.length / size);
    if (again && first) follower = new Follower(first.picture, first.box);
    const boxes = Array.from({ length: count }, (_, i) => {
      const at = backwards ? count - 1 - i : i;
      const picture = { width, height, data: pictures.subarray(at * size, (at + 1) * size) };
      if (box && i === 0) {
        first = { picture: { width, height, data: picture.data.slice() }, box };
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
