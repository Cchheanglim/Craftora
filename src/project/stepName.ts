import type { EditAction } from "./actions";

/** Each layer field a change can touch, by the name photo editors give that step (the first one found wins). */
const FIELD_NAMES: [string, string][] = [
  ["clipped", "Clipping mask"],
  ["aspectLock", "Link width and height"],
  ["text", "Edit text"],
  ["bend", "Warp text"],
  ["font", "Font change"],
  ["angle", "Rotate"],
  ["rotate", "Rotate"],
  ["size", "Free transform"],
  ["aspect", "Free transform"],
  ["crop", "Crop"],
  ["mirror", "Flip"],
  ["x", "Move"],
  ["y", "Move"],
  ["opacity", "Opacity change"],
  ["fillOpacity", "Fill change"],
  ["blend", "Blending change"],
  ["style", "Layer style"],
  ["adjustment", "Adjustment change"],
  ["adjust", "Adjust"],
  ["look", "Filter"],
  ["effect", "Effect"],
  ["maskDensity", "Mask density"],
  ["maskFeather", "Mask feather"],
  ["name", "Rename layer"],
  ["fx", "Layer effect"],
];

/** The History panel's name for the step `edit` makes. */
export function stepName(edit: EditAction): string {
  switch (edit.type) {
    case "updateClip": {
      const keys = Object.keys(edit.patch);
      if (keys.includes("clipped")) return edit.patch.clipped ? "Create clipping mask" : "Release clipping mask";
      return FIELD_NAMES.find(([field]) => keys.includes(field))?.[1] ?? "Layer change";
    }
    case "setImage": {
      const keys = Object.keys(edit.patch);
      if (edit.name) return edit.name;
      // Before guides: Canvas size moves the guides with the picture.
      if (keys.includes("width") || keys.includes("height")) return "Canvas size";
      if (keys.includes("guides")) return "Guides";
      return keys.includes("background") ? "Background colour" : "Picture change";
    }
    case "updateTrack": {
      const keys = Object.keys(edit.patch);
      if (keys.includes("hidden")) return edit.patch.hidden ? "Hide layer" : "Show layer";
      if (keys.includes("locked")) return edit.patch.locked ? "Lock layer" : "Unlock layer";
      return "Layer change";
    }
    case "setMask":
      return edit.mask ? "Layer mask" : "Delete layer mask";
    case "maskOff":
      return edit.off ? "Disable layer mask" : "Enable layer mask";
    case "paint":
      return edit.by ? { enhance: "AI enhance", remove: "Remove brush", heal: "Spot healing", healbrush: "Healing brush", clone: "Clone stamp", blur: "Blur", sharpen: "Sharpen", smudge: "Smudge", skin: "Smooth skin", whiten: "Whiten teeth", brighten: "Brighten eyes", tint: "Colour brush", liquify: "Liquify" }[edit.by] : "Paint";
    case "cutOut":
      return "Remove background";
    case "applyMask":
      return "Apply layer mask";
    case "addText":
      return "New text layer";
    case "addShape":
      return "New shape layer";
    case "addAdjustment":
      return `New ${edit.name.replace(/ \d+$/, "")} layer`;
    case "addClip":
    case "addTrack":
      return "New layer";
    case "deleteClip":
    case "removeTrack":
      return "Delete layer";
    case "duplicateClip":
      return "Duplicate layer";
    case "pasteClip":
      return "Paste";
    case "moveTrack":
      return "Layer order";
    case "groupLayers":
      return "Group layers";
    case "ungroup":
      return "Ungroup layers";
    default:
      // The action's own name in words ("moveClip" → "Move clip").
      return edit.type.replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`).replace(/^./, (c) => c.toUpperCase());
  }
}
