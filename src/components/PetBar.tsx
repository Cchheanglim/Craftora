import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { inDesktopApp } from "../lib/engine";
import { lessMotion, preference } from "../lib/preferences";
import { PETS, PET_H, PET_KINDS, PET_W, STEPS_A_SECOND, clicked, crowded, keepPets, newPet, petPicture, petsOut, poseOf, stepPet, type Pet, type PetKind, type Pose } from "../lib/pets";
import { SEASON_CHOICES, drawAir, drawSeason, keepSeason, pickedSeason, seasonShown } from "../lib/seasons";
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

/** Puts pixels down on a canvas `size` screen pixels each. */
const dots = (context: CanvasRenderingContext2D, size: number) => (x: number, y: number, colour: string) => {
  context.fillStyle = colour;
  context.fillRect(x * size, y * size, size, size);
};

/**
 * The pixel pets along the top of Home (owner 2026-12-22, after the VS Code pets) in a season's scenery, with the paw
 * button that picks who's out, their colours and the season. Each click brings the next thing a pet can do. Nothing is drawn while Craftora
 * is minimized. With Settings' "Pets keep going" off they sleep, drawn once a second, while another program is in front;
 * with less movement they sit still.
 */
export function PetBar() {
  const [choice, setChoice] = useState(petsOut);
  const [season, setSeason] = useState(pickedSeason);
  const [open, setOpen] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  /** The scenery, drawn once: only the pets and what's in the air are drawn each step. */
  const sceneRef = useRef<HTMLCanvasElement>(null);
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
    const shownSeason = seasonShown(season);
    const always = preference("petsInBackground");
    let step = 0;
    let naps = 0;
    let timer = 0;
    let minimized = false;
    const long = () => Math.floor(canvas.width / pixelSize()) - 2;

    const draw = (asleep: boolean) => {
      const size = pixelSize();
      const rows = Math.floor(canvas.height / size);
      // On the ground of the scenery, or on the bar's line.
      const ground = rows - (shownSeason ? 2 : 1);
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.imageSmoothingEnabled = false;
      const dot = dots(context, size);
      // Stands on the canvas's foot, where the picture's last row is.
      const foot = canvas.height / size - rows;
      context.save();
      context.translate(0, foot * size);
      if (shownSeason) drawAir(shownSeason, Math.floor(canvas.width / size), rows, step, dot);
      for (const pet of pets.current) {
        const shown: Pet = asleep ? { ...pet, doing: "sleep", done: naps * STEPS_A_SECOND, heart: 0 } : still ? { ...pet, doing: "sit", done: 0 } : pet;
        const { pose, lift, turned, things = [] } = poseOf(shown);
        const art = picture(pet.kind, choice[pet.kind].colour, pose);
        const left = pet.way < 0 !== Boolean(turned);
        context.save();
        context.translate((pet.x + (left ? art.width : 0)) * size, (ground - PET_H - lift) * size);
        context.scale(left ? -1 : 1, 1);
        context.drawImage(art, 0, 0, art.width * size, art.height * size);
        context.restore();
        // Its things, on the side it faces: they stay put while it turns round for a moment.
        for (const { art: rowsOf, colours, x, y, upright } of things) {
          rowsOf.forEach((row, j) => {
            const wide = row.length;
            for (let i = 0; i < wide; i++) {
              if (row[i] === ".") continue;
              const at = pet.way > 0 ? x + i : PET_W - 1 - x - (upright ? wide - 1 - i : i);
              dot(pet.x + 1 + at, ground - PET_H + 1 + y + j, colours[row[i]]);
            }
          });
        }
      }
      context.restore();
    };

    const wake = () => {
      window.clearInterval(timer);
      const awake = always || document.hasFocus();
      draw(!awake && !still);
      if (still || minimized || document.hidden || (pets.current.length === 0 && !(shownSeason && awake))) return;
      if (!awake) {
        timer = window.setInterval(() => (naps++, draw(true)), 1000);
        return;
      }
      timer = window.setInterval(() => {
        step++;
        pets.current = pets.current.map((pet) => stepPet(pet, long(), Math.random, crowded(pet, pets.current)));
        draw(false);
      }, 1000 / STEPS_A_SECOND);
    };
    const fit = () => {
      const box = canvas.parentElement!;
      const mostBefore = Math.max(1, long() - PET_W);
      const [width, height] = [box.clientWidth, box.clientHeight].map((px) => Math.floor(px * window.devicePixelRatio));
      const scene = sceneRef.current!;
      for (const each of [canvas, scene]) {
        if (each.width === width && each.height === height) continue;
        [each.width, each.height] = [width, height];
        each.style.width = `${width / window.devicePixelRatio}px`;
        each.style.height = `${height / window.devicePixelRatio}px`;
      }
      const size = pixelSize();
      const behind = scene.getContext("2d")!;
      behind.setTransform(1, 0, 0, 1, 0, 0);
      behind.clearRect(0, 0, width, height);
      behind.translate(0, height % size);
      if (shownSeason) drawSeason(shownSeason, Math.floor(width / size), Math.floor(height / size), dots(behind, size));
      const most = Math.max(0, long() - PET_W);
      pets.current = PET_KINDS.filter((kind) => choice[kind].out).map((kind) => {
        const pet = pets.current.find((p) => p.kind === kind);
        // In a narrower or wider window they keep their places along it, instead of piling up at the end.
        return pet ? { ...pet, x: Math.min(most, Math.round((pet.x * most) / mostBefore)) } : newPet(kind, long());
      });
      wake();
    };
    const watch = new ResizeObserver(fit);
    watch.observe(canvas.parentElement!);
    // The page isn't told when its window is minimized, but Windows gives the window no size then.
    const sized = inDesktopApp
      ? getCurrentWindow().onResized(({ payload: { width } }) => {
          if (minimized === (width === 0)) return;
          minimized = !minimized;
          wake();
        })
      : null;
    window.addEventListener("focus", wake);
    window.addEventListener("blur", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      window.clearInterval(timer);
      watch.disconnect();
      void sized?.then((stop) => stop());
      window.removeEventListener("focus", wake);
      window.removeEventListener("blur", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [choice, season]);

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
        <canvas ref={sceneRef} aria-hidden="true" />
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          onPointerMove={(e) => (e.currentTarget.style.cursor = under(e) ? "pointer" : "")}
          onPointerDown={(e) => {
            const hit = under(e);
            if (hit && !lessMotion()) pets.current = pets.current.map((pet) => (pet === hit ? clicked(pet) : pet));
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
            <p>Click one to let it out or send it home. Click it on the bar to see what it can do.</p>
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
            <h2>Season</h2>
            <div className="segmented pets__seasons" role="group" aria-label="Season">
              {SEASON_CHOICES.map(([id, name]) => (
                <button key={id} type="button" aria-pressed={season === id} onClick={() => (setSeason(id), keepSeason(id))}>
                  {name}
                </button>
              ))}
            </div>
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
