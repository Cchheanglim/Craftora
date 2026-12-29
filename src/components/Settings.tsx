import { Fragment, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { relaunch } from "@tauri-apps/plugin-process";
import { cacheSize, checkAddress, clearCache, deleteSpeechModel, errorText, getAdBlock, getProxy, inDesktopApp, interfaceSizes, openDataFolder, problemReport, setAdBlock, setInterfaceSize, setProxy, speechModels, startWithWindows, type CacheSize, type ProxyState, type Startup, type SpeechModelId, type SpeechModels } from "../lib/engine";
import { deleteEraser, ERASER_MB, eraserReady } from "../lib/erase";
import { store, stored } from "../lib/stored";
import { Icon } from "./Icon";
import { AiConnections } from "./AiConnections";
import { Links, UpdateControls, type LinkSettings } from "./Home";
import { PageSearch, PageTabs } from "./PictureCard";
import type { Updates } from "../lib/updates";
import { LOOKS, type Colour, type Look, type Theme } from "../lib/theme";
import blackPicture from "../assets/looks/black.webp";
import blocksPicture from "../assets/looks/blocks.webp";
import classicPicture from "../assets/looks/classic.webp";
import greyPicture from "../assets/looks/grey.webp";
import leftPicture from "../assets/looks/left.webp";
import { MAX_RUNNING } from "../state/useQueue";
import { formatSize } from "../project/exportPlan";
import { captionsModel, preference, resetPreference, setCaptionsModel, setPreference, SPEECH_MODEL_INFO, SPEECH_MODELS, usePreference, type Preference } from "../lib/preferences";
import { Select } from "./Select";
import { useConfirm } from "./ConfirmDialog";
import { setShowHiddenLists, showHiddenLists } from "./Hidden";
import { setWelcomeHidden, welcomeHidden } from "./WelcomeDialog";
import { SHORTCUTS, comboOf, keysOf, refusal, resetKeys, setKeys, shortcutsNow } from "../lib/shortcuts";
import "./Settings.css";

/** Each look's name, picture and what sets it apart. */
const LOOK_CARDS: Record<Look, [string, string, string]> = {
  blocks: ["Separate blocks", blocksPicture, "Every panel is its own block. Tools stand two side by side."],
  black: ["Black room", blackPicture, "Almost black, without lines, so your picture stands out most."],
  grey: ["Studio grey", greyPicture, "Lighter grey, a title bar on every panel, raised buttons."],
  left: ["Layers on the left", leftPicture, "Layers left, settings along the whole right side."],
  classic: ["Classic", classicPicture, "How Craftora looked before. The Image editor is always dark."],
};

const COLOURS: [Colour, string][] = [
  ["dark", "Dark"],
  ["light", "Light"],
];

const LOOK_HINT = "How Craftora is laid out and coloured, on every page. Each one works in Dark and in Light, and you can switch any time: nothing in your projects changes.";

/** Interface sizes in percent of the standard look; Rust (lib.rs) reads the same key at start. */
const SIZES: [number, string][] = [
  [90, "90%"],
  [100, "100%"],
  [110, "110%"],
  [125, "125%"],
];
const SIZE_KEY = "craftora.interfaceSize";
/** lib.rs has the same `DEFAULT_SIZE`. */
const DEFAULT_SIZE = 90;

function changeSize(size: number) {
  store(SIZE_KEY, size === DEFAULT_SIZE ? null : String(size));
  if (inDesktopApp) void setInterfaceSize(size).catch(() => {});
}

interface SettingsProps {
  theme: Theme;
  onTheme: (theme: Theme) => void;
  outputDir: string;
  /** Picks the save folder; absent in the browser preview. */
  onChooseOutputDir?: () => void;
  downloadsDir: string;
  /** Picks the downloads folder; absent in the browser preview. */
  onChooseDownloadsDir?: () => void;
  /** Where finished files go when those two can't be saved in. */
  backupDir: string;
  onChooseBackupDir?: () => void;
  /** How many downloads and exports run at the same time. */
  maxRunning: number;
  onMaxRunning: (count: number) => void;
  /** Settings for fetching links; absent in the browser preview. */
  links?: LinkSettings;
  updates: Updates;
  /** Puts every dragged panel size back. */
  onResetPanels: () => void;
}

type Category = "general" | "look" | "files" | "editor" | "image" | "captions" | "notifications" | "assistant" | "privacy" | "network" | "shortcuts" | "about";

/** The tabs, in order; `intro` heads the category. */
const CATEGORIES: { id: Category; label: string; intro: string }[] = [
  { id: "general", label: "General", intro: "How Craftora starts and keeps itself up to date." },
  { id: "look", label: "Appearance", intro: "Colours, the see-through glass look, the size of everything and how much moves on screen." },
  { id: "files", label: "Files", intro: "Where finished videos (exports) and downloads are saved, and how many Craftora works on at once." },
  { id: "editor", label: "Video editor", intro: "Importing files, lining clips up on the timeline, and the editor's GIFs and Sound FX tabs." },
  { id: "image", label: "Image editor", intro: "What the Image editor shows over the picture and how layers move. The View menu changes the same choices." },
  { id: "captions", label: "Captions", intro: "Captions are the words shown on screen. Craftora writes them from what people say in the video." },
  { id: "notifications", label: "Notifications", intro: "What Craftora tells you when something finishes." },
  { id: "assistant", label: "Assistant", intro: "The AI services the assistant can use. Switch one off to leave it out of the assistant; its key (the code that lets Craftora use that service) stays saved." },
  { id: "privacy", label: "Privacy", intro: "What you've hidden, ads on websites you open in Craftora, the websites you've logged in to, and Craftora's temporary files." },
  { id: "network", label: "Network", intro: "Sending Craftora's internet traffic through another computer (a proxy). Most people don't need this." },
  { id: "shortcuts", label: "Shortcuts", intro: "Every keyboard shortcut, by where it works. Click a key to change it, then press the new keys. Shortcuts don't act while you type in a box." },
  { id: "about", label: "About", intro: "This copy of Craftora: a report for when something goes wrong, where it keeps your work, its licences, and putting every setting back." },
];

/** One setting on the page: what search reads (name, hint, extra words) and how it shows; `reset` puts it back. */
interface Item {
  category: Category;
  label: string;
  hint?: string;
  words?: string;
  show: () => ReactNode;
  reset?: () => void;
}

const REPO = "https://github.com/Cchheanglim/Craftora";

/** One setting: its name and what it does on the left, the control on the right. */
function Row({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children?: ReactNode }) {
  return (
    <div className="set-row">
      <div className="set-row__text">
        <span className="set-row__label">{label}</span>
        {hint && <div className="set-row__hint">{hint}</div>}
      </div>
      {children && <div className="set-row__control">{children}</div>}
    </div>
  );
}

/** A switch of two or more buttons; `value` is the pressed one, `off` lists the ones that can't be picked. */
function Choice<T extends string | number | boolean>({
  label,
  options,
  value,
  onChange,
  off = [],
}: {
  label: string;
  options: [T, string][];
  value: T;
  onChange: (value: T) => void;
  off?: T[];
}) {
  return (
    <div className="segmented set-choice" role="group" aria-label={label}>
      {options.map(([id, text]) => (
        <button key={String(id)} type="button" aria-pressed={value === id} disabled={off.includes(id)} onClick={() => onChange(id)}>
          {text}
        </button>
      ))}
    </div>
  );
}

/** A small on/off choice (lib/preferences.ts) as a two-button switch. */
function PreferenceRow({ name, label, hint, choices: [yes, no] }: { name: Preference; label: string; hint: string; choices: [string, string] }) {
  const on = usePreference(name);
  const options: [boolean, string][] = [
    [true, yes],
    [false, no],
  ];
  return (
    <Row label={label} hint={hint}>
      <Choice
        label={label}
        // Off comes first, as on every switch; two named choices keep the usual one first.
        options={no === "Off" || no === "Hide" ? options.reverse() : options}
        value={on}
        onChange={(next) => setPreference(name, next)}
      />
    </Row>
  );
}

// The Export picture window keeps its own two (imageEnhance, imageAi); the Image editor's View menu its rulers and guides,
// its Move bar Auto-select.
const PREFERENCES: [Category, Preference, string, string, [string, string]][] = [
  ["look", "lessMotion", "Less movement on screen", "Turns off sliding, fading and moving pictures, like the previews that play when you point at a card. For anyone who finds movement distracting or gets dizzy from it. Craftora does this by itself when Windows' animation effects are off.", ["On", "Off"]],
  ["look", "homePets", "Pets", "The little pixel pets that live along the top of every page but the Image editor. The button with an egg, next to Queue, picks who's out, their colours and the season, and has treats and toys to give them. Off takes them and that button away.", ["On", "Off"]],
  ["look", "petsInBackground", "Pets keep going while you use another program", "On: they carry on walking and playing for as long as you can see Craftora. Off: they lie down and sleep until you come back, which saves a little battery.", ["On", "Off"]],
  ["editor", "timelineSnap", "Clips jump into line on the timeline", "While you drag a clip, its edge or the playhead, it jumps to the nearest cut, clip edge or the playhead so they meet exactly. Turn it off to place things anywhere. A track's Magnet is something else: it keeps clips back to back.", ["On", "Off"]],
  ["notifications", "finishSound", "Sound when a download or export finishes", "So you know it's done without watching. Plays even while you're using another program.", ["On", "Off"]],
  ["notifications", "notifyWindows", "Pop-up message when something finishes", "A message in the corner of the screen when a download or export finishes or fails while you're using another program. Click it to go to Craftora.", ["On", "Off"]],
  ["image", "imageRulers", "Rulers", "Measuring bars along the top and left of the picture, in pixels, for placing things exactly (View > Rulers, Ctrl+R).", ["Show", "Hide"]],
  ["image", "imageGuides", "Guides", "Lines you drag out of the rulers to line things up. They're never part of the picture (View > Guides, Ctrl+;).", ["Show", "Hide"]],
  ["image", "imageGrid", "Grid", "Lines over the picture to help you line things up: one every 100 pixels, fainter ones every 25. They're never part of the picture (View > Grid, Ctrl+').", ["Show", "Hide"]],
  ["image", "imageSnap", "Snap", "A layer you drag jumps into place at the picture's edges and middle, the guides and the grid, so it lines up exactly. Turn it off to place things freely (View > Snap, Ctrl+Shift+;).", ["On", "Off"]],
  ["image", "imageSmartGuides", "Smart guides", "While you drag a layer, a line shows when it lines up with another layer, and it settles there (View > Smart guides).", ["On", "Off"]],
  ["image", "imageAutoSelect", "Move tool picks the layer you click", "On: clicking part of the picture picks that layer to move. Off: you always move the layer picked in the Layers panel (the Move bar's Auto-select).", ["On", "Off"]],
  ["editor", "importToTimeline", "When you import a file from this PC", "Add to timeline puts it straight into your video. Just import keeps it under In this project, so you can drag it in where you want it. Links you fetch always go onto the timeline.", ["Add to timeline", "Just import"]],
  ["editor", "lightPlayback", "Play big videos from a small copy", "Videos sharper than 1080p play smoothly and jump right away, because the editor shows a small copy that Craftora makes in the background. Your file stays as it is, and finished videos always come from it. Copies you haven't used for a week are cleared. A change counts from the next time you open a project.", ["On", "Off"]],
  ["files", "exportOnGpu", "Make videos with", "The graphics card makes finished videos several times faster. Pick Processor (the PC's main chip) only if exports from this PC look wrong or fail: it's slower but works on every PC. The Export panel's Best quality always uses the processor.", ["Graphics card", "Processor"]],
  ["captions", "captionsOnGpu", "Make captions with", "The graphics card makes captions much faster. Pick Processor (the PC's main chip) only if captions fail on this PC. A PC without a graphics card uses the processor anyway.", ["Graphics card", "Processor"]],
  ["editor", "showCat", "The cat in the GIFs tab", "Craftora's little cat that keeps an empty GIFs tab company. Hide it if it's in your way: the tab then just says it's empty.", ["Show", "Hide"]],
  ["editor", "fxFromAnywhere", "What the editor's GIFs and Sound FX tabs list", "From anywhere: every GIF and sound you have, in the Media library, the Audio tab or any folder. Only those tabs: just what you put in the Media library's GIFs and Sound FX tabs, for a shorter list.", ["From anywhere", "Only those tabs"]],
];

/** Every word typed is somewhere in the setting's name, hint, extra words or category. */
function matches(item: Item, query: string) {
  const text = `${CATEGORIES.find((c) => c.id === item.category)?.label} ${item.label} ${item.hint ?? ""} ${item.words ?? ""}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => text.includes(word));
}

const BACKUP_HINT = "If a finished video can't be saved in the folders above, like when a drive is unplugged, it goes here instead.";

export function Settings({ theme, onTheme, outputDir, onChooseOutputDir, downloadsDir, onChooseDownloadsDir, backupDir, onChooseBackupDir, maxRunning, onMaxRunning, links, updates, onResetPanels }: SettingsProps) {
  const [category, setCategory] = useState<Category>("general");
  const [query, setQuery] = useState("");
  // Bumped by Reset to defaults, so the rows read their settings again.
  const [round, setRound] = useState(0);
  const { ask, dialog } = useConfirm();

  const items: Item[] = [
    ...(inDesktopApp
      ? [
          {
            category: "general",
            label: START_LABEL,
            hint: START_HINT,
            words: "start with windows startup boot turn on tray autostart launch background",
            show: () => <StartRow />,
            reset: () => void (startChange = startWithWindows(false).catch(() => {})),
          } satisfies Item,
        ]
      : []),
    {
      category: "general",
      label: "Welcome guide when Craftora opens",
      hint: "A short guide to importing files, pasting a link and finding your way around. Choose Don't show once you know your way.",
      words: "start startup tips intro help",
      show: () => <WelcomeRow />,
      reset: () => setWelcomeHidden(false),
    },
    {
      category: "general",
      label: "What you see when Craftora opens",
      hint: START_PAGE_HINT,
      words: "start page home last project reopen resume continue",
      show: () => <PreferenceRow name="startOnHome" label="What you see when Craftora opens" hint={START_PAGE_HINT} choices={["Home", "Your last project"]} />,
      reset: () => resetPreference("startOnHome"),
    },
    {
      category: "general",
      label: "Check for updates",
      hint: `Craftora${updates.version ? ` ${updates.version}` : ""}${import.meta.env.DEV ? " (development build)" : ""}`,
      words: "update version automatically install",
      show: () => (
        <Row
          label="Updates"
          hint={
            <span className="home__about">
              <UpdateControls updates={updates} />
            </span>
          }
        />
      ),
    },
    {
      category: "look",
      label: "Look",
      hint: LOOK_HINT,
      words: `theme layout style panels ${LOOKS.map((id) => LOOK_CARDS[id][0]).join(" ")}`,
      show: () => (
        <div className="set-row set-row--stack">
          <div className="set-row__text">
            <span className="set-row__label">Look</span>
            <div className="set-row__hint">{LOOK_HINT}</div>
          </div>
          <div className="set-looks" role="group" aria-label="Look">
            {LOOKS.map((id) => {
              const [name, picture, about] = LOOK_CARDS[id];
              return (
                <button key={id} type="button" className="set-looks__card" aria-pressed={theme.look === id} onClick={() => onTheme({ ...theme, look: id })}>
                  <img src={picture} alt="" width={360} height={202} loading="lazy" draggable={false} />
                  <span className="set-looks__name">{name}</span>
                  <span className="set-looks__about">{about}</span>
                </button>
              );
            })}
          </div>
        </div>
      ),
      reset: () => onTheme({ look: LOOKS[0], colour: "dark", glass: false, followWindows: false }),
    },
    {
      category: "look",
      label: "Colours",
      hint: "Dark is easier on the eyes in a dim room; Light is white, for bright rooms. Both give videos, pictures and links their own colours.",
      words: "theme dark light red",
      show: () => (
        <Row label="Colours" hint={`Dark is easier on the eyes in a dim room; Light is white, for bright rooms. Both give videos, pictures and links their own colours.${theme.followWindows ? " While Craftora follows Windows, Light comes by itself when Windows is light." : ""}`}>
          <Choice label="Colours" options={COLOURS} value={theme.colour} off={theme.followWindows ? ["light"] : []} onChange={(colour) => onTheme({ ...theme, colour })} />
        </Row>
      ),
      // Look's reset puts it back too.
      reset: () => {},
    },
    {
      category: "look",
      label: "Turn light or dark with Windows",
      hint: "For people who switch Windows between light and dark: Craftora changes with it (light when Windows is light, dark when it's dark).",
      words: "theme dark mode light mode system automatic",
      show: () => (
        <Row label="Turn light or dark with Windows" hint="For people who switch Windows between light and dark: Craftora changes with it (light when Windows is light, dark when it's dark).">
          <Choice
            label="Turn light or dark with Windows"
            options={[
              [false, "Off"],
              [true, "On"],
            ]}
            value={theme.followWindows}
            onChange={(followWindows) => onTheme({ ...theme, followWindows, colour: followWindows && theme.colour === "light" ? "dark" : theme.colour })}
          />
        </Row>
      ),
      // Look's reset puts it back too.
      reset: () => {},
    },
    {
      category: "look",
      label: "See-through panels (glass)",
      hint: "The panels let the colours of the video playing glow through softly. It only changes the look.",
      words: "theme transparent",
      show: () => (
        <Row label="See-through panels (glass)" hint="The panels let the colours of the video playing glow through softly. It only changes the look.">
          <Choice
            label="See-through panels (glass)"
            options={[
              [false, "Off"],
              [true, "On"],
            ]}
            value={theme.glass}
            onChange={(glass) => onTheme({ ...theme, glass })}
          />
        </Row>
      ),
      // Look's reset puts it back too.
      reset: () => {},
    },
    {
      category: "look",
      label: "Size of text and buttons",
      hint: SIZE_HINT,
      words: "zoom scale bigger smaller text font",
      show: () => <SizeRow />,
      reset: () => changeSize(DEFAULT_SIZE),
    },
    {
      category: "files",
      label: "Save finished videos and pictures in",
      hint: outputDir,
      words: "save folder location output",
      show: () => (
        <Row label="Save finished videos and pictures in" hint={<span className="mono">{outputDir}</span>}>
          {onChooseOutputDir && (
            <button type="button" className="btn btn--secondary" onClick={onChooseOutputDir}>
              <Icon name="folder" size={14} />
              Change
            </button>
          )}
        </Row>
      ),
    },
    {
      category: "files",
      label: "Save downloaded videos in",
      hint: downloadsDir,
      words: "save folder location",
      show: () => (
        <Row label="Save downloaded videos in" hint={<span className="mono">{downloadsDir}</span>}>
          {onChooseDownloadsDir && (
            <button type="button" className="btn btn--secondary" onClick={onChooseDownloadsDir}>
              <Icon name="folder" size={14} />
              Change
            </button>
          )}
        </Row>
      ),
    },
    {
      category: "files",
      label: "Backup folder",
      hint: BACKUP_HINT,
      words: "save folder location missing renamed deleted drive usb",
      show: () => (
        <Row
          label="Backup folder"
          hint={
            <>
              {BACKUP_HINT}
              <div className="mono">{backupDir}</div>
            </>
          }
        >
          {onChooseBackupDir && (
            <button type="button" className="btn btn--secondary" onClick={onChooseBackupDir}>
              <Icon name="folder" size={14} />
              Change
            </button>
          )}
        </Row>
      ),
    },
    {
      category: "files",
      label: "How many downloads and exports at once",
      hint: "More at once finishes a long list sooner, but each one goes slower and the PC gets busier. 2 suits most PCs. Live recordings don't count.",
      words: "queue simultaneous parallel",
      show: () => (
        <Row label="How many downloads and exports at once" hint="More at once finishes a long list sooner, but each one goes slower and the PC gets busier. 2 suits most PCs. Live recordings don't count.">
          <Choice label="How many downloads and exports at once" options={[1, 2, 3, 4].map((n): [number, string] => [n, String(n)])} value={maxRunning} onChange={onMaxRunning} />
        </Row>
      ),
      reset: () => onMaxRunning(MAX_RUNNING),
    },
    ...PREFERENCES.map(([cat, name, label, hint, choices]): Item => ({
      category: cat,
      label,
      hint,
      show: () => <PreferenceRow name={name} label={label} hint={hint} choices={choices} />,
      reset: () => resetPreference(name),
    })),
    {
      category: "look",
      label: "Panel sizes",
      hint: PANELS_HINT,
      words: "reset width height drag layout timeline side panel layers",
      show: () => <PanelsRow onReset={onResetPanels} />,
      reset: onResetPanels,
    },
    ...(inDesktopApp
      ? [
          { category: "captions", label: "How accurate captions are (speech model)", words: "whisper speech model download delete", show: () => <CaptionsModelRow /> },
          { category: "assistant", label: "AI connections", words: "ai key provider model", show: () => <AiConnections /> },
          { category: "privacy", label: "Hidden items", hint: "Things you hide on Projects, Media library, Downloads, History and Exports.", words: "hide hidden list", show: () => <HiddenRow /> },
          { category: "privacy", label: "Block ads on websites you open in Craftora", hint: "For example when you log in to a website so a video can be fetched.", words: "ads trackers block adblock tracking", show: () => <AdsRow /> },
          { category: "privacy", label: "Temporary files (cache)", hint: CACHE_HINT, words: "cache clear space disk storage free delete", show: () => <CacheRow /> },
          { category: "privacy", label: "AI eraser", hint: "What the Image editor's Remove brush works with.", words: "remove brush erase object ai download delete space disk free", show: () => <EraserRow /> },
          { category: "network", label: "Proxy", hint: "Send Craftora's internet traffic through another computer, so websites see its address instead of yours.", words: "http address vpn check", show: () => <ProxyRow /> },
        ] satisfies Item[]
      : []),
    ...(links ? [{ category: "privacy", label: "Websites", hint: "The websites you've logged in to inside Craftora.", words: "links sign in signed cookies login logins sites", show: () => <Links links={links} /> } satisfies Item] : []),
    {
      category: "shortcuts",
      label: "Keyboard shortcuts",
      words: `keys keyboard ${SHORTCUTS.map((k) => `${k.label} ${k.keys.join(" ")}`).join(" ")}`,
      show: () => <ShortcutList query={query} />,
      reset: resetKeys,
    },
    ...(inDesktopApp
      ? [
          { category: "about", label: "Copy a problem report", hint: REPORT_HINT, words: "report problem bug diagnostics help support log error", show: () => <ReportRow /> },
          { category: "about", label: "Where Craftora keeps your projects", hint: FOLDER_HINT, words: "folder data backup files location appdata", show: () => <FolderRow /> },
        ] satisfies Item[]
      : []),
    {
      category: "about",
      label: "Licences and privacy",
      words: "licence license third party notices releases",
      show: () => (
        <Row label="Licences and privacy" hint="Craftora's licence, the open-source parts it's built with, what it keeps on this PC, and every release.">
          <div className="set-links">
            {[
              ["Licences", `${REPO}/blob/main/THIRD_PARTY_NOTICES.md`],
              ["Privacy", `${REPO}/blob/main/PRIVACY.md`],
              ["Releases", `${REPO}/releases`],
            ].map(([label, url]) => (
              <a key={label} className="btn btn--ghost" href={url} target="_blank" rel="noreferrer">
                {label}
              </a>
            ))}
          </div>
        </Row>
      ),
    },
    {
      category: "about",
      label: "Put every setting back",
      hint: RESET_ALL_HINT,
      words: "reset defaults factory restore everything all",
      show: () => (
        <Row label="Put every setting back" hint={RESET_ALL_HINT}>
          <button type="button" className="btn btn--secondary" onClick={() => void resetAll()}>
            <Icon name="undo" size={14} />
            Reset everything
          </button>
        </Row>
      ),
    },
  ];

  const searching = query.trim() !== "";
  const found = searching ? items.filter((item) => matches(item, query)) : [];
  const here = items.filter((item) => item.category === category);
  const current = CATEGORIES.find((c) => c.id === category)!;
  const resettable = here.filter((item) => item.reset);
  const resetCategory = async () => {
    const ok = await ask({
      title: `Reset ${current.label}?`,
      message: `${resettable.map((item) => item.label).join(", ")} will go back to how Craftora comes.`,
      note: "Projects, media and downloaded files aren't touched.",
      confirmLabel: "Reset",
    });
    if (!ok) return;
    for (const item of resettable) item.reset!();
    setRound((n) => n + 1);
  };
  const resetAll = async () => {
    const ok = await ask({
      title: "Reset every setting?",
      message: "Colours, text size, panel sizes, shortcuts, notifications, the editors' choices and the rest go back to how Craftora comes. Opening when your PC starts is turned off.",
      note: "Projects, media, save folders, website logins, AI keys and hidden items aren't touched.",
      confirmLabel: "Reset everything",
    });
    if (!ok) return;
    for (const item of items) item.reset?.();
    setRound((n) => n + 1);
  };

  return (
    <section className="pc-page set-page" aria-labelledby="settings-title">
      <header className="pc-head">
        <div>
          <h1 id="settings-title">Settings</h1>
          <p>How Craftora looks, where files go, and how links are fetched.</p>
        </div>
      </header>

      <div className="set-body">
        <div className="pc-bar">
          <div className="pc-bar__start">
            <PageTabs
              tabs={CATEGORIES.filter((c) => items.some((item) => item.category === c.id))}
              // No tab is picked while searching: the finds come from every category.
              value={searching ? ("" as Category) : category}
              onChange={(id) => {
                setQuery("");
                setCategory(id);
              }}
              label="Settings categories"
            />
          </div>
          <div className="pc-bar__end">
            <PageSearch id="settings-search" value={query} onChange={setQuery} placeholder="Search settings" />
          </div>
        </div>

        <div className="set-content" key={round}>
          {searching ? (
            found.length ? (
              CATEGORIES.filter((c) => found.some((item) => item.category === c.id)).map((c) => (
                <section key={c.id} className="set-group">
                  <div className="pc-bar">
                    <div className="pc-bar__start">
                      <h2>{c.label}</h2>
                    </div>
                  </div>
                  {found
                    .filter((item) => item.category === c.id)
                    .map((item) => (
                      <Fragment key={item.label}>{item.show()}</Fragment>
                    ))}
                </section>
              ))
            ) : (
              <p className="set-row__hint set-empty">No setting matches “{query.trim()}”. Try another word, such as folder, colour or proxy.</p>
            )
          ) : (
            <section className="set-group" aria-label={current.label}>
              <div className="set-intro">
                <p className="set-row__hint">{current.intro}</p>
                {resettable.length > 0 && (
                  <button type="button" className="btn btn--ghost" onClick={() => void resetCategory()}>
                    Reset to defaults
                  </button>
                )}
              </div>
              {here.map((item) => (
                <Fragment key={item.label}>{item.show()}</Fragment>
              ))}
            </section>
          )}
        </div>
      </div>
      {dialog}
    </section>
  );
}

/** Which speech model makes captions from the sound, and room back from the ones downloaded but not used. */
function CaptionsModelRow() {
  const [models, setModels] = useState<SpeechModels | null>(null);
  const [chosen, setChosen] = useState(captionsModel);
  const [message, setMessage] = useState<string | null>(null);
  const { ask, dialog } = useConfirm();
  const load = () => void speechModels(preference("captionsOnGpu")).then(setModels, () => {});
  useEffect(load, []);
  if (!models) return null;
  const value = chosen ?? models.recommended;
  const others = models.models.filter((m) => m.installed && m.id !== value);
  const megabytes = (bytes: number) => Math.round(bytes / 1e6);
  const deleteOthers = async () => {
    // Hundreds of MB to download again if one is wanted after all.
    const ok = await ask({
      title: "Delete the other speech models?",
      message: `${others.map((m) => SPEECH_MODEL_INFO[m.id].name).join(" and ")} (${megabytes(others.reduce((sum, m) => sum + m.bytes, 0))} MB) leave this PC. ${SPEECH_MODEL_INFO[value].name} stays.`,
      confirmLabel: "Delete",
      danger: true,
      note: "Picking one again later downloads it again.",
    });
    if (!ok) return;
    setMessage(null);
    try {
      for (const m of others) await deleteSpeechModel(m.id);
    } catch (err) {
      setMessage(errorText(err));
    }
    load();
  };
  return (
    <Row
      label="How accurate captions are (speech model)"
      hint={`The part that listens to the video and writes down what's said. Bigger ones make fewer mistakes but take longer and are bigger downloads. ${SPEECH_MODEL_INFO[value].advice} Best for this PC: ${SPEECH_MODEL_INFO[models.recommended].name}.`}
    >
      <div className="set-speech">
        <Select<SpeechModelId>
          value={value}
          options={SPEECH_MODELS.map((id) => ({ value: id, label: `${SPEECH_MODEL_INFO[id].name}, ${megabytes(models.models.find((m) => m.id === id)?.bytes ?? 0)} MB` }))}
          onChange={(id) => {
            setCaptionsModel(id);
            setChosen(id);
          }}
          title="Speech model for captions"
        />
        {others.length > 0 && (
          <button type="button" className="btn btn--ghost" onClick={() => void deleteOthers()}>
            Delete the other downloaded models ({megabytes(others.reduce((sum, m) => sum + m.bytes, 0))} MB)
          </button>
        )}
        {message && <p className="set-row__hint">{message}</p>}
      </div>
      {dialog}
    </Row>
  );
}

/** The shortcuts by where they work; while searching, only those with every word typed. A click on a key catches the
 *  next keys pressed as its new ones, unless they clash. */
function ShortcutList({ query }: { query: string }) {
  const [, setRound] = useState(0);
  const [catching, setCatching] = useState<{ id: string; at: number } | null>(null);
  const [refused, setRefused] = useState<{ id: string; text: string } | null>(null);
  useEffect(() => {
    if (!catching) return;
    // Ahead of every other key handler, so the keys pressed change the shortcut instead of doing it.
    const caught = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === "Escape") return setCatching(null);
      const keys = comboOf(e);
      // A modifier on its own: wait for the rest.
      if (!keys) return;
      setCatching(null);
      const why = refusal(catching.id, catching.at, keys);
      if (why) return setRefused({ id: catching.id, text: why });
      const own = SHORTCUTS.find((k) => k.id === catching.id)!.keys;
      const next = keysOf(catching.id).map((old, i) => (i === catching.at ? keys : old));
      setKeys(catching.id, next.join() === own.join() ? null : next);
      setRefused(null);
      setRound((n) => n + 1);
    };
    window.addEventListener("keydown", caught, true);
    return () => window.removeEventListener("keydown", caught, true);
  }, [catching]);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const now = shortcutsNow();
  const shown = now.filter((k) => {
    const text = `${k.group} ${k.label} ${k.when ?? ""} ${k.keys.join(" ")}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
  // While searching for a word in another setting's name, the whole list matched only through its own words.
  const list = shown.length ? shown : now;
  return (
    <div className="set-keys">
      {[...new Set(list.map((k) => k.group))].map((group) => (
        <section key={group}>
          <h3>{group}</h3>
          {list
            .filter((k) => k.group === group)
            .map((k) => {
              const own = SHORTCUTS.find((s) => s.id === k.id)!.keys;
              const changed = k.keys.join() !== own.join();
              return (
                <div key={k.id} className="set-keys__item">
                  <div className="set-keys__row">
                    <span>
                      {k.label}
                      {k.when && <span className="set-keys__when"> ({k.when})</span>}
                    </span>
                    <span className="set-keys__keys">
                      {changed && (
                        <button type="button" className="set-keys__reset" onClick={() => (setKeys(k.id, null), setRefused(null), setRound((n) => n + 1))}>
                          Reset
                        </button>
                      )}
                      {k.keys.map((key, i) => (
                        <Fragment key={i}>
                          {i > 0 && " or "}
                          {k.fixed ? (
                            <kbd title="Set by its own part of Craftora">{key}</kbd>
                          ) : (
                            <button
                              type="button"
                              className="set-key"
                              aria-label={`${k.label}: ${key}. Change`}
                              aria-pressed={catching?.id === k.id && catching.at === i}
                              onClick={() => (setRefused(null), setCatching({ id: k.id, at: i }))}
                            >
                              <kbd>{catching?.id === k.id && catching.at === i ? "Press keys…" : key}</kbd>
                            </button>
                          )}
                        </Fragment>
                      ))}
                    </span>
                  </div>
                  {refused?.id === k.id && <p className="set-keys__refused">{refused.text} Pick other keys.</p>}
                </div>
              );
            })}
        </section>
      ))}
    </div>
  );
}

/** Interface size; the sizes too big for this screen are greyed (moving to a larger screen frees them). */
function SizeRow() {
  const [size, setSize] = useState(() => Number(stored(SIZE_KEY)) || DEFAULT_SIZE);
  const [fits, setFits] = useState<number[] | null>(null);
  useEffect(() => {
    if (!inDesktopApp) return;
    const check = () => void interfaceSizes().then(setFits, () => {});
    check();
    // A new size or another screen changes the window's size.
    addEventListener("resize", check);
    return () => removeEventListener("resize", check);
  }, []);
  const off = SIZES.map(([s]) => s).filter((s) => fits && !fits.includes(s) && s !== size);
  const names = off.map((s) => `${s}%`);
  return (
    <Row
      label="Size of text and buttons"
      hint={`${SIZE_HINT}${names.length ? ` ${names.join(" and ")} need${names.length > 1 ? "" : "s"} a bigger screen.` : ""}`}
    >
      <Choice
        label="Size of text and buttons"
        options={SIZES}
        value={size}
        off={off}
        onChange={(next) => {
          changeSize(next);
          setSize(next);
        }}
      />
    </Row>
  );
}

const START_LABEL = "Open Craftora when your PC starts";
const START_HINT =
  "Craftora opens by itself in the background when you turn on your PC: no window, just its icon by the clock. Handy if you use it every day: one click on the icon and it's there.";
const SIZE_HINT = "Makes text, buttons and pictures larger or smaller all at once: larger is easier to read, smaller fits more on a small screen.";
/** The last change to Start with Windows (it lives in Windows, startup.rs): a row drawn again after Reset reads after it. */
let startChange: Promise<unknown> = Promise.resolve();

function StartRow() {
  const [state, setState] = useState<Startup | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const take = (asked: Promise<Startup>) => {
    startChange = asked.then(setState, (err) => setMessage(errorText(err)));
  };
  useEffect(() => void startChange.then(() => take(startWithWindows())), []);
  return (
    <Row
      label={START_LABEL}
      hint={
        <>
          {START_HINT}
          {state?.blocked && " It's switched off in Windows itself: turn Craftora on in Windows Settings > Apps > Startup."}
          {message && <p>{message}</p>}
        </>
      }
    >
      {state && (
        <Choice
          label={START_LABEL}
          options={[
            [false, "Off"],
            [true, "On"],
          ]}
          value={state.on}
          off={state.blocked ? [true] : []}
          onChange={(on) => {
            setState({ ...state, on });
            setMessage(null);
            take(startWithWindows(on));
          }}
        />
      )}
    </Row>
  );
}

const START_PAGE_HINT =
  "Home shows your recent projects and exports. Your last project opens the video or picture you worked on last, ready to carry on: handy if you usually pick up where you left off.";

const PANELS_HINT =
  "Puts back the panels you made wider, narrower, taller or shorter by dragging their edges: the timeline, the side panels, the track buttons and the Image editor's Layers list.";

/** Dragged panel sizes back to how they come. */
function PanelsRow({ onReset }: { onReset: () => void }) {
  const [done, setDone] = useState(false);
  return (
    <Row label="Panel sizes" hint={<>{PANELS_HINT}{done && <p>Done. Every panel is back to its usual size.</p>}</>}>
      <button
        type="button"
        className="btn btn--secondary"
        onClick={() => {
          onReset();
          setDone(true);
        }}
      >
        <Icon name="undo" size={14} />
        Put back
      </button>
    </Row>
  );
}

const REPORT_HINT =
  "If fetching a link or playing a video goes wrong, this copies a short record of what Craftora just did. Paste it in a message to whoever helps you. Web addresses are left out, so it doesn't say which websites you used.";

/** The fetch-and-play record (diag.rs) on the clipboard, for whoever helps. */
function ReportRow() {
  const [note, setNote] = useState<string | null>(null);
  const copy = async () => {
    try {
      const report = await problemReport();
      // Only its title line: nothing was fetched or played since Craftora opened.
      if (report.trim().split("\n").length < 2) {
        setNote("Nothing in it yet. Craftora writes it while it fetches links and plays videos: do the thing that went wrong once more, then copy the report.");
        return;
      }
      await navigator.clipboard.writeText(report);
      setNote("Copied. Paste it into your message with Ctrl+V.");
    } catch (err) {
      setNote(`Couldn't copy the report: ${errorText(err)}`);
    }
  };
  return (
    <Row label="Copy a problem report" hint={<>{REPORT_HINT}{note && <p>{note}</p>}</>}>
      <button type="button" className="btn btn--secondary" onClick={() => void copy()}>
        <Icon name="copy" size={14} />
        Copy report
      </button>
    </Row>
  );
}

const FOLDER_HINT = "Opens the folder on this PC with your projects, settings and lists, for example to copy them somewhere safe as a backup.";

function FolderRow() {
  const [note, setNote] = useState<string | null>(null);
  return (
    <Row label="Where Craftora keeps your projects" hint={<>{FOLDER_HINT}{note && <p>{note}</p>}</>}>
      <button type="button" className="btn btn--secondary" onClick={() => void openDataFolder().catch((err) => setNote(errorText(err)))}>
        <Icon name="folder" size={14} />
        Open folder
      </button>
    </Row>
  );
}

const RESET_ALL_HINT =
  "Every setting on these pages goes back to how Craftora comes, for when something looks or works oddly after changing things. Your projects, media, save folders, website logins, AI keys and hidden items stay.";

const CACHE_HINT = "Files Craftora keeps so previews play smoothly and websites open faster.";
const sizeText = (bytes: number) => formatSize(bytes / 1e6);

/** The cache's size and Clear now; what's open keeps the previews it plays. */
function CacheRow() {
  const [size, setSize] = useState<CacheSize | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  useEffect(() => void cacheSize().then(setSize, () => {}), []);
  const total = size ? size.previews + size.websites : 0;
  const clear = async () => {
    setClearing(true);
    try {
      const left = await clearCache();
      const kept = left.previews + left.websites;
      setNote(`Freed ${sizeText(Math.max(0, total - kept))}.${left.previews > 0 ? ` ${sizeText(left.previews)} stays because what's open uses it.` : ""}`);
      setSize(left);
    } catch (err) {
      setNote(errorText(err));
    }
    setClearing(false);
  };
  return (
    <Row
      label="Temporary files (cache)"
      hint={
        <>
          Files Craftora keeps so previews play smoothly{size && ` (${sizeText(size.previews)})`} and websites open faster{size && ` (${sizeText(size.websites)})`}.
          Clearing them frees space on your PC. Craftora makes them again when it needs them, so a preview can take a moment the first time. Your logins,
          projects, media and downloads stay.
          {note && <p>{note}</p>}
        </>
      }
    >
      <button type="button" className="btn btn--secondary" disabled={!size || total === 0 || clearing} onClick={() => void clear()}>
        <Icon name="trash" size={14} />
        {clearing ? "Clearing…" : "Clear now"}
      </button>
    </Row>
  );
}

/** The Remove brush's download: whether it's here, and its room back. */
function EraserRow() {
  const [there, setThere] = useState<boolean | null>(null);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => void eraserReady().then(setThere, () => {}), []);
  const remove = async () => {
    setNote(null);
    try {
      await deleteEraser();
      setThere(false);
    } catch (err) {
      setNote(errorText(err));
    }
  };
  return (
    <Row
      label="AI eraser"
      hint={
        <>
          {there ? `What the Image editor's Remove brush works with (${ERASER_MB} MB). Delete it to free the space; the brush asks before getting it again.` : "What the Image editor's Remove brush works with. It isn't on this PC: the brush asks before getting it."}
          {note && <p>{note}</p>}
        </>
      }
    >
      <button type="button" className="btn btn--secondary" disabled={!there} onClick={() => void remove()}>
        <Icon name="trash" size={14} />
        Delete
      </button>
    </Row>
  );
}

function WelcomeRow() {
  const [shown, setShown] = useState(() => !welcomeHidden());
  return (
    <Row label="Welcome guide when Craftora opens" hint="A short guide to importing files, pasting a link and finding your way around. Choose Don't show once you know your way.">
      <Choice
        label="Welcome guide when Craftora opens"
        options={[
          [false, "Don't show"],
          [true, "Show"],
        ]}
        value={shown}
        onChange={(on) => {
          setWelcomeHidden(!on);
          setShown(on);
        }}
      />
    </Row>
  );
}

function HiddenRow() {
  const [showHidden, setShowHidden] = useState(showHiddenLists);
  return (
    <Row
      label="Hidden items"
      hint="Things you hide on Projects, Media library, Downloads, History and Exports go into a folded Hidden list at the bottom of each page. Choose Don't show and those lists disappear completely, so nobody using this PC can open them. Nothing is deleted: choose Show to find and unhide them again."
    >
      <Choice
        label="Hidden items"
        options={[
          [false, "Don't show"],
          [true, "Show"],
        ]}
        value={showHidden}
        onChange={(on) => {
          setShowHidden(on);
          setShowHiddenLists(on);
        }}
      />
    </Row>
  );
}

function AdsRow() {
  const [adBlock, setAdBlockState] = useState<boolean | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => void getAdBlock().then(setAdBlockState).catch(() => {}), []);
  if (adBlock === null) return null;
  return (
    <Row
      label="Block ads on websites you open in Craftora"
      hint={
        <>
          For example when you log in to a website so a video can be fetched. Block uses Microsoft Edge's own list of ad and tracking companies, so pages load
          faster and follow you around less. If a website's login or video player stops working, pick Don't block. Pop-ups, downloads and links that open other programs stay blocked
          either way, to keep harmful software out. A change applies to pages you open after it.
          {message && <p>{message}</p>}
        </>
      }
    >
      <Choice
        label="Block ads on websites you open in Craftora"
        options={[
          [false, "Don't block"],
          [true, "Block"],
        ]}
        value={adBlock}
        onChange={(on) => {
          setAdBlockState(on);
          void setAdBlock(on).catch((err) => setMessage(errorText(err)));
        }}
      />
    </Row>
  );
}

/** A proxy for every connection Craftora makes, and a check of the address websites see. */
function ProxyRow() {
  const [state, setState] = useState<ProxyState | null>(null);
  const [draft, setDraft] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    void getProxy().then((s) => {
      setState(s);
      setDraft(s.proxy ?? "");
    });
  }, []);
  const save = async (proxy: string | null) => {
    try {
      const next = await setProxy(proxy);
      setState(next);
      setDraft(next.proxy ?? "");
      setMessage(next.proxy ? `Saved. Connections now go through ${next.proxy}.` : "Proxy off. Connections go directly.");
    } catch (err) {
      setMessage(errorText(err));
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void save(draft.trim() || null);
  };
  const check = async () => {
    setChecking(true);
    try {
      setMessage(`Websites see your connection as ${await checkAddress()}.`);
    } catch (err) {
      setMessage(errorText(err));
    } finally {
      setChecking(false);
    }
  };
  if (!state) return null;
  return (
    <div className="set-row set-row--stack">
      <div className="set-row__text">
        <label className="set-row__label" htmlFor="proxy">
          Proxy
        </label>
        <p className="set-row__hint">
          A proxy is another computer your internet traffic goes through, so websites see its address instead of yours. Leave this empty unless you have
          one: a VPN app needs nothing here, it already covers your whole PC. Only addresses starting with http:// work. <strong>Check</strong> shows the
          address websites see now.
        </p>
      </div>
      <form className="set-proxy" onSubmit={submit}>
        <input id="proxy" className="field mono" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="http://127.0.0.1:8080" spellCheck={false} />
        <button type="submit" className="btn btn--secondary" disabled={draft.trim() === (state.proxy ?? "")}>
          Save
        </button>
        {state.proxy && (
          <button type="button" className="btn btn--ghost" onClick={() => void save(null)}>
            Turn off
          </button>
        )}
        <button type="button" className="btn btn--ghost" disabled={checking} onClick={() => void check()}>
          <Icon name="shield" size={14} />
          {checking ? "Checking…" : "Check"}
        </button>
      </form>
      {message && <p className="set-row__hint">{message}</p>}
      {state.proxy !== state.window && (
        <div className="set-proxy">
          <span className="set-row__hint">Restart Craftora so everything uses it, website logins and some previews too.</span>
          <button type="button" className="btn btn--secondary" onClick={() => void relaunch()}>
            Restart now
          </button>
        </div>
      )}
    </div>
  );
}
