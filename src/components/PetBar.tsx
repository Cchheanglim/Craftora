import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { inDesktopApp } from "../lib/engine";
import { lessMotion, preference, setPreference } from "../lib/preferences";
import { GIFTS, PETS, PET_H, PET_KINDS, PET_W, STEPS_A_SECOND, clicked, keepPets, newPet, petPicture, petsOut, poseOf, type GiftKind, type Pet, type PetKind, type Pose } from "../lib/pets";
import { MOST_GIFTS, newGift, stepBar, type Gift } from "../lib/petPlay";
import { SEASON_CHOICES, drawAir, drawSeason, keepSeason, pickedSeason, seasonShown } from "../lib/seasons";
import "./PetBar.css";

/** A pet's pixel in screen pixels: whole ones, so it stays sharp at every size (about 2 of the page's). */
const pixelSize = () => Math.max(1, Math.round(2 * window.devicePixelRatio));

/** Every picture drawn once, a pixel each, with a thin dark edge so pale pets show on Light too. */
const pictures = new Map<string, HTMLCanvasElement>();
function drawn(key: string, rows: string[], colours: Record<string, string>): HTMLCanvasElement {
  const made = pictures.get(key);
  if (made) return made;
  const canvas = document.createElement("canvas");
  canvas.width = rows[0].length + 2;
  canvas.height = rows.length + 2;
  const context = canvas.getContext("2d")!;
  const filled = (x: number, y: number) => (rows[y]?.[x] ?? ".") !== ".";
  for (let y = -1; y <= rows.length; y++) {
    for (let x = -1; x <= rows[0].length; x++) {
      if (filled(x, y)) context.fillStyle = colours[rows[y][x]];
      else if (filled(x - 1, y) || filled(x + 1, y) || filled(x, y - 1) || filled(x, y + 1)) context.fillStyle = "rgb(0 0 0 / 0.5)";
      else continue;
      context.fillRect(x + 1, y + 1, 1, 1);
    }
  }
  pictures.set(key, canvas);
  return canvas;
}
const picture = (kind: PetKind, colour: string, pose: Pose) => drawn(`${kind} ${colour} ${pose}`, petPicture(kind, pose), PETS[kind].colours[colour]);
const giftPicture = (kind: GiftKind) => drawn(kind, GIFTS[kind].art, GIFTS[kind].colours);

/** The Craftora cat's head, as on the app's own icon (docs/logo.svg), for the button. */
function CatFace() {
  return (
    <svg className="pets__cat" viewBox="146 306 628 598" aria-hidden="true">
      <path
        className="pets__cat-fur"
        d="M196 600 214 350Q220 316 248 334L378 442Q460 420 542 442L672 334Q700 316 706 350L724 566Q760 620 760 690C760 810 640 890 460 890S160 810 160 690Q160 620 196 566Z"
      />
      <path d="M232 548 244 386 352 478ZM688 548 676 386 568 478Z" fill="#ff8fa1" />
      <ellipse cx="340" cy="650" rx="62" ry="72" fill="#ffc93c" />
      <ellipse cx="340" cy="654" rx="20" ry="50" fill="#0b0b0d" />
      <path d="M516 668Q576 600 636 668" fill="none" stroke="#ffc93c" strokeWidth="38" strokeLinecap="round" />
      <path d="M426 742H494L460 782Z" fill="#ff8fa1" />
    </svg>
  );
}

/** Puts a picture on a canvas of its own size, `size` screen pixels each. */
function show(canvas: HTMLCanvasElement, art: HTMLCanvasElement, size = pixelSize()) {
  canvas.width = art.width * size;
  canvas.height = art.height * size;
  canvas.style.width = `${canvas.width / window.devicePixelRatio}px`;
  const context = canvas.getContext("2d")!;
  context.imageSmoothingEnabled = false;
  context.drawImage(art, 0, 0, canvas.width, canvas.height);
}

/** What the pointer carries: a pet off the bar, or something for them. */
type Carried = { pet: PetKind } | { gift: Gift };

/** Puts pixels down on a canvas `size` screen pixels each. */
const dots = (context: CanvasRenderingContext2D, size: number) => (x: number, y: number, colour: string) => {
  context.fillStyle = colour;
  context.fillRect(x * size, y * size, size, size);
};

/**
 * The pixel pets along the top bar (owner 2026-12-22, after the VS Code pets) in a season's scenery: all along Home's
 * (`whole`), after the link box on other pages. The button with a pet's face picks who's out, their colours and the
 * season, and has things to drag to them (petPlay.ts). A click on a pet brings the next thing it can do; dragged, it's
 * carried and drops back on the bar. The pets go step by step, the air behind them glides. Nothing is drawn while Craftora is minimized. With Settings' "Pets keep going" off
 * they sleep, drawn once a second, while another program is in front; with less movement they sit still.
 */
export function PetBar({ whole = false }: { whole?: boolean }) {
  const [choice, setChoice] = useState(petsOut);
  const [season, setSeason] = useState(pickedSeason);
  const [open, setOpen] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  /** The scenery, drawn once: only the pets are drawn each step, and what's in the air each frame. */
  const sceneRef = useRef<HTMLCanvasElement>(null);
  const airRef = useRef<HTMLCanvasElement>(null);
  /** How far the air has drifted, in steps: it goes on from there after a pause or a new pet. */
  const drifted = useRef(0);
  const pets = useRef<Pet[]>([]);
  const gifts = useRef<Gift[]>([]);
  /** Draws the bar as it is now, and the ground's row on it (counted from its top, in the pets' pixels). */
  const bar = useRef({ draw: () => {}, ground: 0 });
  /** The last press became a drag: the click that follows it isn't one. */
  const dragged = useRef(false);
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
    let naps = 0;
    let timer = 0;
    let frame = 0;
    let last = 0;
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
      bar.current.ground = ground + foot;
      const lay = (gift: Gift) => {
        if (gift.held) return;
        const art = giftPicture(gift.kind);
        context.drawImage(art, (gift.x - 1) * size, (ground - art.height + 2 - gift.up) * size, art.width * size, art.height * size);
      };
      // A cushion under who sleeps on it, the rest in front.
      gifts.current.filter((gift) => gift.kind === "cushion").forEach(lay);
      for (const pet of pets.current) {
        if (pet.held) continue;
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
      gifts.current.filter((gift) => gift.kind !== "cushion").forEach(lay);
      context.restore();
    };
    bar.current.draw = () => draw(false);

    const drawSky = () => {
      const air = airRef.current!;
      const sky = air.getContext("2d")!;
      const size = pixelSize();
      sky.setTransform(1, 0, 0, 1, 0, 0);
      sky.clearRect(0, 0, air.width, air.height);
      if (!shownSeason) return;
      sky.setTransform(size, 0, 0, size, 0, air.height % size);
      drawAir(shownSeason, Math.floor(air.width / size), Math.floor(air.height / size), drifted.current, (x, y, width, height, colour) => {
        sky.fillStyle = colour;
        sky.fillRect(x, y, width, height);
      });
    };
    const drift = (now: number) => {
      frame = requestAnimationFrame(drift);
      // Every other frame of a 144 Hz screen: nothing in the air goes faster than a few pixels a second.
      if (now - last < 13) return;
      drifted.current += (Math.min(now - last, 100) / 1000) * STEPS_A_SECOND;
      last = now;
      drawSky();
    };

    const wake = () => {
      window.clearInterval(timer);
      cancelAnimationFrame(frame);
      const awake = always || document.hasFocus();
      draw(!awake && !still);
      drawSky();
      if (still || minimized || document.hidden || !canvas.width || (pets.current.length === 0 && !(shownSeason && awake))) return;
      if (!awake) {
        timer = window.setInterval(() => (naps++, draw(true)), 1000);
        return;
      }
      if (shownSeason) {
        last = performance.now();
        frame = requestAnimationFrame(drift);
      }
      timer = window.setInterval(() => {
        ({ pets: pets.current, gifts: gifts.current } = stepBar(pets.current, gifts.current, long()));
        draw(false);
      }, 1000 / STEPS_A_SECOND);
    };
    const fit = () => {
      const box = canvas.parentElement;
      // The strip just went away: the watcher below can still call once before it's switched off.
      if (!box || !sceneRef.current || !airRef.current) return;
      const mostBefore = Math.max(1, long() - PET_W);
      const [width, height] = [box.clientWidth, box.clientHeight].map((px) => Math.floor(px * window.devicePixelRatio));
      const scene = sceneRef.current;
      for (const each of [canvas, scene, airRef.current]) {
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
      if (shownSeason) drawSeason(shownSeason, Math.floor(width / size), Math.floor(height / size), dots(behind, size), !whole);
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
      cancelAnimationFrame(frame);
      watch.disconnect();
      void sized?.then((stop) => stop());
      window.removeEventListener("focus", wake);
      window.removeEventListener("blur", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [choice, season, whole]);

  // The panel closes on a click anywhere else (the bar is part of it), or Escape.
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !boxRef.current?.contains(e.target as Node) && e.target !== canvasRef.current && setOpen(false);
    const escape = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", away);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", escape);
    };
  }, [open]);

  /** A point of the window on the bar, in the pets' pixels: how far along, and how high above the ground. */
  const spot = ({ clientX, clientY }: { clientX: number; clientY: number }) => {
    const box = canvasRef.current!.getBoundingClientRect();
    const k = window.devicePixelRatio / pixelSize();
    return { along: (clientX - box.left) * k, high: bar.current.ground - (clientY - box.top) * k };
  };
  /** What's under the pointer, the front one first: a gift nobody sleeps on, or a pet. */
  const under = (e: { clientX: number; clientY: number }): Carried | undefined => {
    const { along, high } = spot(e);
    const gift = [...gifts.current].reverse().find(({ kind, x, up, by }) => {
      const { art } = GIFTS[kind];
      return !by && along >= x - 1 && along <= x + art[0].length + 1 && high >= up - 1 && high <= up + art.length + 1;
    });
    if (gift) return { gift };
    const pet = [...pets.current].reverse().find((p) => along >= p.x && along < p.x + PET_W + 2);
    return pet && { pet: pet.kind };
  };
  const setPet = (kind: PetKind, next: (pet: Pet) => Pet) => (pets.current = pets.current.map((pet) => (pet.kind === kind ? next(pet) : pet)));

  /**
   * Follows a press on a pet, or on something for them: a click until the pointer has moved a little, then it's carried,
   * drawn under the pointer over the whole window (the bar is too low to lift anything on it). Let go of over the bar, it
   * drops there; elsewhere a pet comes back to the bar and the rest is put away.
   */
  const carry = (e: ReactPointerEvent, what: Carried, onClick?: () => void) => {
    if (e.button !== 0 || lessMotion()) return;
    e.preventDefault();
    dragged.current = false;
    const from = [e.clientX, e.clientY];
    const hand = document.createElement("canvas");
    hand.className = "pets__carried";
    let way: 1 | -1 = 1;
    let last = e.clientX;
    let timer = 0;
    let gift = "gift" in what ? what.gift : null;
    const art = () => ("pet" in what ? picture(what.pet, choice[what.pet].colour, Date.now() % 400 < 200 ? "jump" : "run1") : giftPicture(what.gift.kind));
    const wide = art().width - 2;
    const setGift = (next: Partial<Gift>) => {
      gift = { ...gift!, ...next };
      gifts.current = [...gifts.current.filter((g) => g.id !== gift!.id), gift].slice(-MOST_GIFTS);
    };
    const paint = () => {
      show(hand, art());
      hand.style.transform = `translate(-50%, -50%) scaleX(${"pet" in what ? way : 1})`;
    };
    const move = (ev: PointerEvent) => {
      if (!dragged.current) {
        if (Math.hypot(ev.clientX - from[0], ev.clientY - from[1]) < 4) return;
        dragged.current = true;
        document.body.classList.add("is-carrying");
        document.body.append(hand);
        paint();
        if ("pet" in what) {
          setPet(what.pet, (pet) => ({ ...pet, held: true, food: undefined, bed: undefined }));
          timer = window.setInterval(paint, 200);
        }
      }
      if (Math.abs(ev.clientX - last) > 2) [way, last] = [ev.clientX > last ? 1 : -1, ev.clientX];
      hand.style.left = `${ev.clientX}px`;
      hand.style.top = `${ev.clientY}px`;
      // They follow it along the bar, wherever it is in the window.
      if (gift) setGift({ held: true, x: Math.round(spot(ev).along - wide / 2) });
      bar.current.draw();
    };
    const end = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      window.clearInterval(timer);
      hand.remove();
      document.body.classList.remove("is-carrying");
      if (!dragged.current) return void (ev.type === "pointerup" && onClick?.());
      const { along, high } = spot(ev);
      const box = canvasRef.current!.getBoundingClientRect();
      const most = Math.floor(canvasRef.current!.width / pixelSize()) - 2;
      const over = ev.type === "pointerup" && ev.clientX >= box.left - 12 && ev.clientX <= box.right + 12 && ev.clientY >= box.top - 12 && ev.clientY <= box.bottom + 24;
      // It falls from where it's let go of, as high as the bar shows.
      const drop = (tall: number) => Math.round(Math.max(1, Math.min(bar.current.ground - tall / 2, high - tall / 2)));
      if ("pet" in what) setPet(what.pet, (pet) => ({ ...pet, held: false, way, done: 0, up: over ? drop(PET_H) : Math.round(bar.current.ground - PET_H / 2), x: Math.max(0, Math.min(most - PET_W, Math.round(along - PET_W / 2))) }));
      else if (over) setGift({ ...newGift(gift!.kind, gift!.x, drop(GIFTS[gift!.kind].art.length), way), id: gift!.id, held: false });
      else gifts.current = gifts.current.filter((g) => g.id !== gift!.id);
      bar.current.draw();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };
  /** Without dragging (a click, or the keyboard): it drops somewhere on the bar. */
  const give = (kind: GiftKind) => {
    const most = Math.floor(canvasRef.current!.width / pixelSize()) - 2 - GIFTS[kind].art[0].length;
    gifts.current = [...gifts.current, newGift(kind, Math.round(Math.max(0, most) * Math.random()), 15)].slice(-MOST_GIFTS);
  };
  const out = PET_KINDS.filter((kind) => choice[kind].out);

  return (
    <>
      <div className={whole ? "pets is-whole" : "pets"}>
        <canvas ref={sceneRef} aria-hidden="true" />
        <canvas ref={airRef} aria-hidden="true" />
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          onPointerMove={(e) => (e.currentTarget.style.cursor = !lessMotion() && under(e) ? "grab" : "")}
          onPointerDown={(e) => {
            const hit = under(e);
            if (hit) carry(e, hit, "pet" in hit ? () => setPet(hit.pet, clicked) : undefined);
          }}
        />
      </div>
      <div ref={boxRef} className="pets__pick">
        <button type="button" className="btn btn--icon" aria-label="Pets" title="Pick your pets" aria-expanded={open} aria-controls="pets-panel" onClick={() => setOpen((o) => !o)}>
          <CatFace />
        </button>
        {open && (
          <section id="pets-panel" className="pets__panel" aria-label="Your pets">
            <h2>Your pets</h2>
            <p>Click one to let it out or send it home. On the bar, click it to see what it can do, or pick it up and carry it.</p>
            <ul>
              {PET_KINDS.map((kind) => (
                <li key={kind}>
                  <button type="button" className="pets__pet" aria-pressed={choice[kind].out} onClick={() => change(kind, { out: !choice[kind].out })}>
                    <Drawn art={picture(kind, choice[kind].colour, "sit")} />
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
            {out.length > 0 && !lessMotion() && (
              <>
                <h2>Give them something</h2>
                <p>Drag it up to the bar, or click it. Each pet has a favourite food.</p>
                <div className="pets__gifts">
                  {(Object.keys(GIFTS) as GiftKind[]).map((kind) => (
                    <button key={kind} type="button" className="pets__pet" onPointerDown={(e) => carry(e, { gift: newGift(kind, 0) })} onClick={() => (dragged.current ? (dragged.current = false) : give(kind))}>
                      <span>
                        <Drawn art={giftPicture(kind)} larger={1} />
                      </span>
                      {GIFTS[kind].name}
                    </button>
                  ))}
                </div>
              </>
            )}
            <h2>Season</h2>
            <div className="segmented pets__seasons" role="group" aria-label="Season">
              {SEASON_CHOICES.map(([id, name]) => (
                <button key={id} type="button" aria-pressed={season === id} onClick={() => (setSeason(id), keepSeason(id))}>
                  {name}
                </button>
              ))}
            </div>
            <div className="pets__off">
              <p>Settings &gt; Appearance brings them back.</p>
              <button type="button" className="btn btn--secondary" onClick={() => setPreference("homePets", false)}>
                Turn pets off
              </button>
            </div>
          </section>
        )}
      </div>
    </>
  );
}

/** A picture in the page, its pixels as big as on the bar or `larger` by so many screen pixels. */
function Drawn({ art, larger = 0 }: { art: HTMLCanvasElement; larger?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => show(ref.current!, art, pixelSize() + larger), [art, larger]);
  return <canvas ref={ref} aria-hidden="true" />;
}
