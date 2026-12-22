import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { lessMotion } from "../lib/preferences";
import { PETS, PET_H, PET_KINDS, PET_W, STEPS_A_SECOND, crowded, keepPets, newPet, petPicture, petsOut, poseOf, startled, stepPet, type Pet, type PetKind, type Pose } from "../lib/pets";
import { Icon } from "./Icon";
import "./PetBar.css";

/** A pet's pixel in screen pixels: whole ones, so it stays sharp at every size (about 2 of the page's). */
const pixelSize = () => Math.max(1, Math.round(2 * window.devicePixelRatio));

/** Every picture drawn once, a pixel each, with a thin dark edge so pale pets show on Light too. */
const pictures = new Map<string, HTMLCanvasElement>();
function picture(kind: PetKind, colour: string, pose: Pose): HTMLCanvasElement {
  const key = `${kind} ${colour} ${pose}`;
  const made = pictures.get(key);
  if (made) return made;
  const canvas = document.createElement("canvas");
  canvas.width = PET_W + 2;
  canvas.height = PET_H + 2;
  const context = canvas.getContext("2d")!;
  const rows = petPicture(kind, pose);
  const filled = (x: number, y: number) => (rows[y]?.[x] ?? ".") !== ".";
  for (let y = -1; y <= PET_H; y++) {
    for (let x = -1; x <= PET_W; x++) {
      if (filled(x, y)) context.fillStyle = PETS[kind].colours[colour][rows[y][x]];
      else if (filled(x - 1, y) || filled(x + 1, y) || filled(x, y - 1) || filled(x, y + 1)) context.fillStyle = "rgb(0 0 0 / 0.5)";
      else continue;
      context.fillRect(x + 1, y + 1, 1, 1);
    }
  }
  pictures.set(key, canvas);
  return canvas;
}

const HEART = [".H.H.", "HHHHH", "HHHHH", ".HHH.", "..H.."];
const ZED = ["ZZZ", "..Z", ".Z.", "ZZZ"];
function stamp(context: CanvasRenderingContext2D, art: string[], colour: string, x: number, y: number, size: number) {
  context.fillStyle = colour;
  art.forEach((row, j) => [...row].forEach((c, i) => c !== "." && context.fillRect((x + i) * size, (y + j) * size, size, size)));
}

/**
 * The pixel pets along the top of Home (owner 2026-12-22, after the VS Code pets), with the paw button that picks who's
 * out and in what colour. A click makes one jump. They sleep, and nothing is drawn, while Craftora isn't in front; with
 * less movement they sit still.
 */
export function PetBar() {
  const [choice, setChoice] = useState(petsOut);
  const [open, setOpen] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pets = useRef<Pet[]>([]);
  const boxRef = useRef<HTMLDivElement>(null);

  const change = (kind: PetKind, next: Partial<{ out: boolean; colour: string }>) => {
    const all = { ...choice, [kind]: { ...choice[kind], ...next } };
    setChoice(all);
    keepPets(all);
  };

  useEffect(() => {
    const canvas = canvasRef.current!;
    const context = canvas.getContext("2d")!;
    const still = lessMotion();
    let timer = 0;
    const long = () => Math.floor(canvas.width / pixelSize()) - 2;

    const draw = (asleep: boolean) => {
      const size = pixelSize();
      const ground = Math.floor(canvas.height / size) - 1;
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.imageSmoothingEnabled = false;
      for (const pet of pets.current) {
        const shown: Pet = asleep ? { ...pet, doing: "sleep", done: 0 } : still ? { ...pet, doing: "sit", done: 0 } : pet;
        const { pose, lift } = poseOf(shown);
        const art = picture(pet.kind, choice[pet.kind].colour, pose);
        const top = ground - PET_H - lift;
        context.save();
        if (pet.way < 0) {
          context.translate((pet.x + art.width) * size, 0);
          context.scale(-1, 1);
        } else context.translate(pet.x * size, 0);
        context.drawImage(art, 0, top * size, art.width * size, art.height * size);
        context.restore();
        // Beside its head, on the side it looks to.
        const beside = pet.way > 0 ? pet.x + PET_W - 1 : pet.x - 2;
        if (shown.doing === "jump") stamp(context, HEART, "#ff4d6a", beside, ground - PET_H + 1, size);
        if (shown.doing === "sleep") stamp(context, ZED, "#9aa0ad", beside - (pet.way > 0 ? 2 : -2), ground - 15 - (Math.floor(shown.done / 9) % 3), size);
      }
    };

    const awake = () => document.hasFocus() && !document.hidden;
    const wake = () => {
      window.clearInterval(timer);
      draw(!awake() && !still);
      if (still || !awake() || pets.current.length === 0) return;
      timer = window.setInterval(() => {
        pets.current = pets.current.map((pet) => stepPet(pet, long(), Math.random, crowded(pet, pets.current)));
        draw(false);
      }, 1000 / STEPS_A_SECOND);
    };
    const fit = () => {
      const box = canvas.parentElement!;
      const [width, height] = [box.clientWidth, box.clientHeight].map((px) => Math.floor(px * window.devicePixelRatio));
      if (canvas.width !== width || canvas.height !== height) {
        [canvas.width, canvas.height] = [width, height];
        canvas.style.width = `${width / window.devicePixelRatio}px`;
        canvas.style.height = `${height / window.devicePixelRatio}px`;
      }
      const most = Math.max(0, long() - PET_W);
      pets.current = PET_KINDS.filter((kind) => choice[kind].out).map((kind) => {
        const pet = pets.current.find((p) => p.kind === kind) ?? newPet(kind, long());
        return pet.x > most ? { ...pet, x: most } : pet;
      });
      wake();
    };
    const watch = new ResizeObserver(fit);
    watch.observe(canvas.parentElement!);
    window.addEventListener("focus", wake);
    window.addEventListener("blur", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      window.clearInterval(timer);
      watch.disconnect();
      window.removeEventListener("focus", wake);
      window.removeEventListener("blur", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [choice]);

  // The panel closes on a click anywhere else, or Escape.
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !boxRef.current?.contains(e.target as Node) && setOpen(false);
    const escape = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", away);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", escape);
    };
  }, [open]);

  /** The pet under the pointer, the front one first. */
  const under = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const at = ((e.clientX - e.currentTarget.getBoundingClientRect().left) * window.devicePixelRatio) / pixelSize();
    return [...pets.current].reverse().find((pet) => at >= pet.x && at < pet.x + PET_W);
  };

  return (
    <>
      <div className="pets">
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          onPointerMove={(e) => (e.currentTarget.style.cursor = under(e) ? "pointer" : "")}
          onPointerDown={(e) => {
            const hit = under(e);
            if (hit && !lessMotion()) pets.current = pets.current.map((pet) => (pet === hit ? startled(pet) : pet));
          }}
        />
      </div>
      <div ref={boxRef} className="pets__pick">
        <button type="button" className="btn btn--icon" aria-label="Pets" title="Pick your pets" aria-expanded={open} aria-controls="pets-panel" onClick={() => setOpen((o) => !o)}>
          <Icon name="paw" size={16} />
        </button>
        {open && (
          <section id="pets-panel" className="pets__panel" aria-label="Your pets">
            <h2>Your pets</h2>
            <p>Click one to let it out or send it home. On the bar, a click makes it jump.</p>
            <ul>
              {PET_KINDS.map((kind) => (
                <li key={kind}>
                  <button type="button" className="pets__pet" aria-pressed={choice[kind].out} onClick={() => change(kind, { out: !choice[kind].out })}>
                    <PetPicture kind={kind} colour={choice[kind].colour} />
                    {PETS[kind].name}
                  </button>
                  <div className="pets__colours" role="group" aria-label={`${PETS[kind].name} colour`}>
                    {Object.entries(PETS[kind].colours).map(([name, colours]) => (
                      <button
                        key={name}
                        type="button"
                        aria-label={name}
                        title={name}
                        aria-pressed={choice[kind].colour === name}
                        style={{ background: colours.F }}
                        onClick={() => change(kind, { colour: name, out: true })}
                      />
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </>
  );
}

function PetPicture({ kind, colour }: { kind: PetKind; colour: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const art = picture(kind, colour, "sit");
    const size = pixelSize();
    canvas.width = art.width * size;
    canvas.height = art.height * size;
    canvas.style.width = `${canvas.width / window.devicePixelRatio}px`;
    const context = canvas.getContext("2d")!;
    context.imageSmoothingEnabled = false;
    context.drawImage(art, 0, 0, canvas.width, canvas.height);
  }, [kind, colour]);
  return <canvas ref={ref} aria-hidden="true" />;
}
