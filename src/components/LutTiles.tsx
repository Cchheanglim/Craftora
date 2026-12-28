import { useEffect, useState, type ReactNode } from "react";
import { addLut, listLuts, pickLuts, removeLut, type Lut } from "../lib/engine";
import { changeGroups, openGroup, putInGroup } from "../lib/groups";
import { drawSteps, loadLut } from "../lib/lut";
import { type LutLook } from "../project/effects";
import { ContextMenu, type MenuItem } from "./ContextMenu";
import { Icon } from "./Icon";

const lookOf = (lut: Lut): LutLook => `lut:${lut.id}:${lut.name}`;
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The LUTs added so far, and a way to read them again. */
export function useLuts(on: boolean) {
  const [luts, setLuts] = useState<Lut[]>([]);
  const [error, setError] = useState<string>();
  const refresh = () => listLuts().then(setLuts, (e) => setError(errorText(e)));
  useEffect(() => void (on && refresh()), [on]);
  const add = async (dropped?: string[]) => {
    setError(undefined);
    const problems: string[] = [];
    const added: string[] = [];
    const paths = dropped ?? (await pickLuts());
    const group = openGroup("looks");
    for (const path of paths) await addLut(path).then((lut) => added.push(lut.id)).catch((e) => problems.push(`${path.split(/[\\/]/).pop()}: ${errorText(e)}`));
    if (group && added.length) changeGroups("looks", (list) => putInGroup(list, added, group));
    if (problems.length) setError(problems.join(" "));
    await refresh();
  };
  const remove = (lut: Lut) =>
    removeLut(lut.id).then(() => {
      changeGroups("looks", (list) => putInGroup(list, [lut.id]));
      return refresh();
    }, (e) => setError(errorText(e)));
  return { luts, error, add, remove };
}

/** Filters > LUTs: a tile for each LUT, the picture under the playhead (`frame`, or Craftora's cat) drawn with it. */
export function LutTiles({ luts, frame, onRemove, moveTo, tile }: { luts: Lut[]; frame?: string; onRemove: (lut: Lut) => void; moveTo: (id: string) => MenuItem; tile: (look: LutLook, name: string, picture?: string) => ReactNode }) {
  const [drawn, setDrawn] = useState<Record<string, string>>({});
  const [menu, setMenu] = useState<{ x: number; y: number; lut: Lut } | null>(null);
  const shown = luts.map((l) => l.id).join();
  useEffect(() => {
    let stop = false;
    const img = new Image();
    img.src = frame || "/craftora.png";
    void img.decode().then(async () => {
      for (const lut of luts) {
        await loadLut(lookOf(lut)).catch(() => {});
        if (stop) return;
        const canvas = document.createElement("canvas");
        [canvas.width, canvas.height] = [img.naturalWidth || 160, img.naturalHeight || 90];
        try {
          drawSteps(canvas, img, [[lookOf(lut), 1]]);
          setDrawn((old) => ({ ...old, [lut.id]: canvas.toDataURL() }));
        } catch {
          // A file that's gone, or a PC without graphics card drawing: its tile shows the plain picture.
        }
      }
    }, () => {});
    return () => void (stop = true);
    // The panel draws again every frame while playing: only other LUTs or another picture need new tiles.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, frame]);
  const tiles = luts.map((lut) => (
    <div
      key={lut.id}
      className="fx-lut"
      title={lut.name}
      onContextMenu={(e) => {
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY, lut });
      }}
    >
      {tile(lookOf(lut), lut.name, drawn[lut.id])}
      <button type="button" className="fx-lut__remove" aria-label={`Remove ${lut.name} from the list`} onClick={() => onRemove(lut)}>
        <Icon name="x" size={12} />
      </button>
    </div>
  ));
  return (
    <>
      {tiles}
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          label={menu.lut.name}
          items={[moveTo(menu.lut.id), "sep", { label: "Remove", icon: "trash", danger: true, onClick: () => onRemove(menu.lut) }]}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );
}
