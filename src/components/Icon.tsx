import { memo } from "react";

/** Stroke icons drawn on a 24px grid, 1.75px stroke (Lucide-compatible shapes). */
const paths = {
  logo: (
    <>
      <path d="M12 2 2 7l10 5 10-5-10-5Z" />
      <path d="m2 17 10 5 10-5" />
      <path d="m2 12 10 5 10-5" />
    </>
  ),
  image: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <circle cx="9" cy="9" r="2" />
      <path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21" />
    </>
  ),
  magnet: (
    <>
      <path d="m6 15-4-4 6.75-6.77a7.79 7.79 0 0 1 11 11L13 22l-4-4 6.39-6.36a2.14 2.14 0 0 0-3-3L6 15" />
      <path d="m5 8 4 4" />
      <path d="m12 15 4 4" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </>
  ),
  download: (
    <>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <path d="m7 10 5 5 5-5" />
      <path d="M12 15V3" />
    </>
  ),
  link: (
    <>
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </>
  ),
  scissors: (
    <>
      <circle cx="6" cy="6" r="3" />
      <circle cx="6" cy="18" r="3" />
      <path d="M20 4 8.12 15.88M14.47 14.48 20 20M8.12 8.12 12 12" />
    </>
  ),
  folder: <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2Z" />,
  play: <path d="M7 4l13 8-13 8Z" fill="currentColor" />,
  pause: (
    <>
      <rect x="6" y="4" width="4" height="16" fill="currentColor" stroke="none" />
      <rect x="14" y="4" width="4" height="16" fill="currentColor" stroke="none" />
    </>
  ),
  stepBack: (
    <>
      <path d="M19 20 9 12l10-8Z" fill="currentColor" />
      <path d="M5 19V5" />
    </>
  ),
  stepForward: (
    <>
      <path d="m5 4 10 8-10 8Z" fill="currentColor" />
      <path d="M19 5v14" />
    </>
  ),
  volume: (
    <>
      <path d="M11 5 6 9H2v6h4l5 4Z" />
      <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
    </>
  ),
  mic: (
    <>
      <path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z" />
      <path d="M19 11a7 7 0 0 1-14 0M12 18v3" />
    </>
  ),
  volumeOff: (
    <>
      <path d="M11 5 6 9H2v6h4l5 4Z" />
      <path d="m22 9-6 6M16 9l6 6" />
    </>
  ),
  stop: <rect x="6" y="6" width="12" height="12" fill="currentColor" stroke="none" />,
  x: <path d="M18 6 6 18M6 6l12 12" />,
  grid: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
    </>
  ),
  sliders: <path d="M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4" />,
  star: <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />,
  frame: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="1" />
      <rect x="7" y="7" width="10" height="10" />
    </>
  ),
  tooth: <path d="M7.5 3C5 3 3.5 5 3.5 7.5c0 2.3 1.2 4 1.9 6.4.6 2.1.8 7.1 2.6 7.1 1.6 0 1.4-4.6 2.5-5.6.8-.7 2.2-.7 3 0 1.1 1 .9 5.6 2.5 5.6 1.8 0 2-5 2.6-7.1.7-2.4 1.9-4.1 1.9-6.4C20.5 5 19 3 16.5 3c-1.7 0-2.8 1-4.5 1s-2.8-1-4.5-1z" />,
  liquify: <path d="M4 8c3-3 5 3 8 0s5-3 8 0M4 16c3-3 5 3 8 0s5-3 8 0" />,
  tint: (
    <>
      <circle cx="17" cy="7" r="3.5" />
      <path d="M3 21c3 0 5.5-1.6 5.5-4.2A3 3 0 0 0 5.6 14C4 14 3 15.1 3 16.6V21zM8 15.5l6.4-6.4" />
    </>
  ),
  skin: (
    <>
      <circle cx="10" cy="9" r="4" />
      <path d="M3 21c0-4.2 3.1-7 7-7s7 2.8 7 7M19 2.5v5M16.5 5h5" />
    </>
  ),
  portrait: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7" />
    </>
  ),
  egg: (
    <>
      <path d="M12 2C8 2 4 8 4 14a8 8 0 0 0 16 0c0-6-4-12-8-12" />
      <path d="m4.1 12.5 3.9 3 4-3 4 3 3.9-3" />
    </>
  ),
  smile: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8 14.5c1 1.3 2.4 2 4 2s3-.7 4-2M9 9.5h.01M15 9.5h.01" />
    </>
  ),
  check: <path d="M20 6 9 17l-5-5" />,
  copy: (
    <>
      <rect x="9" y="9" width="13" height="13" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </>
  ),
  chevronDown: <path d="m6 9 6 6 6-6" />,
  chevronUp: <path d="m6 15 6-6 6 6" />,
  chevronLeft: <path d="m15 6-6 6 6 6" />,
  chevronRight: <path d="m9 6 6 6-6 6" />,
  // A keyframe (the timeline's ◇ button).
  diamond: <path d="M12 3.5 20.5 12 12 20.5 3.5 12Z" />,
  /** A clipped layer's arrow down to its base (Layers panel). */
  clipped: (
    <>
      <path d="m10 15 5 5 5-5" />
      <path d="M4 4h7a4 4 0 0 1 4 4v12" />
    </>
  ),
  terminal: <path d="m4 17 6-6-6-6M12 19h8" />,
  // A video camera: the film-strip drawing read as a window grid at 13 px.
  film: (
    <>
      <rect x="2" y="6" width="14" height="12" rx="2" />
      <path d="M16 10.5l5.2-3.1a.5.5 0 0 1 .8.4v8.4a.5.5 0 0 1-.8.4L16 13.5" />
    </>
  ),
  music: (
    <>
      <path d="M9 18V5l12-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="18" cy="16" r="3" />
    </>
  ),
  alert: (
    <>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 8v4M12 16h.01" />
    </>
  ),
  level: (
    <>
      <path d="M2 16h20" />
      <path d="M4 14 20 6" strokeDasharray="2.5 2.5" />
    </>
  ),
  rotate: (
    <>
      <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5" />
    </>
  ),
  undo: (
    <>
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
    </>
  ),
  redo: (
    <>
      <path d="m15 14 5-5-5-5" />
      <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
    </>
  ),
  trash: (
    <>
      <path d="M3 6h18" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    </>
  ),
  text: (
    <>
      <path d="M4 7V4h16v3" />
      <path d="M9 20h6" />
      <path d="M12 4v16" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  menu: <path d="M4 6h16M4 12h10M4 18h16" />,
  // A stick and a sparkle, as much picture as the icons beside it (the old specks looked faint).
  wand: (
    <>
      <path d="m3 21 9.5-9.5" />
      <path d="M17 3c.4 2.5 1.5 3.6 4 4-2.5.4-3.6 1.5-4 4-.4-2.5-1.5-3.6-4-4 2.5-.4 3.6-1.5 4-4Z" />
      <path d="M7 3.5v3M5.5 5h3" />
    </>
  ),
  upload: (
    <>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <path d="m17 8-5-5-5 5" />
      <path d="M12 3v12" />
    </>
  ),
  panelLeft: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M9 3v18" />
    </>
  ),
  panelRight: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M15 3v18" />
    </>
  ),
  maximize: (
    <>
      <path d="M8 3H5a2 2 0 0 0-2 2v3" />
      <path d="M21 8V5a2 2 0 0 0-2-2h-3" />
      <path d="M3 16v3a2 2 0 0 0 2 2h3" />
      <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
    </>
  ),
  minimize: (
    <>
      <path d="M8 3v3a2 2 0 0 1-2 2H3" />
      <path d="M21 8h-3a2 2 0 0 1-2-2V3" />
      <path d="M3 16h3a2 2 0 0 1 2 2v3" />
      <path d="M16 21v-3a2 2 0 0 1 2-2h3" />
    </>
  ),
  fit: (
    <>
      <path d="M21 12H3" />
      <path d="m7 8-4 4 4 4" />
      <path d="m17 8 4 4-4 4" />
    </>
  ),
  eye: (
    <>
      <path d="M2.06 12.35a1 1 0 0 1 0-.7 10.75 10.75 0 0 1 19.88 0 1 1 0 0 1 0 .7 10.75 10.75 0 0 1-19.88 0" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  eyeOff: (
    <>
      <path d="M10.73 5.08a10.74 10.74 0 0 1 11.2 6.57 1 1 0 0 1 0 .7 10.75 10.75 0 0 1-1.44 2.49" />
      <path d="M14.08 14.16a3 3 0 0 1-4.24-4.24" />
      <path d="M17.48 17.5a10.75 10.75 0 0 1-15.42-5.15 1 1 0 0 1 0-.7 10.75 10.75 0 0 1 4.45-5.14" />
      <path d="m2 2 20 20" />
    </>
  ),
  shield: (
    <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
  ),
  camera: (
    <>
      <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" />
      <circle cx="12" cy="13" r="3" />
    </>
  ),
  waveform: <path d="M2 12h2M6 8v8M10 4v16M14 9v6M18 6v12M22 12h-2" />,
  robot: (
    <>
      <rect x="4" y="8" width="16" height="12" rx="2" />
      <path d="M12 8V4M9 13h.01M15 13h.01M9 17h6M2 13v3M22 13v3" />
    </>
  ),
  radio: (
    <>
      <rect x="2" y="8" width="20" height="13" rx="2" />
      <path d="m6 8 12-5M16 14.5h.01" />
      <circle cx="8" cy="14.5" r="2.5" />
    </>
  ),
  megaphone: <path d="M3 10v4a1 1 0 0 0 1 1h3l9 5V4L7 9H4a1 1 0 0 0-1 1ZM7 15l1.5 5M19 9a3 3 0 0 1 0 6" />,
  pencil: <path d="M17 3a2.85 2.85 0 0 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  captions: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M10.5 10.2a2.2 2.2 0 1 0 0 3.6M17 10.2a2.2 2.2 0 1 0 0 3.6" />
    </>
  ),
  captionsOff: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M10.5 10.2a2.2 2.2 0 1 0 0 3.6M17 10.2a2.2 2.2 0 1 0 0 3.6" />
      <path d="M3 3l18 18" />
    </>
  ),
  // Centred and as big as its neighbours (owner 2026-12-17: it looked small beside Filters and Shapes).
  sparkle: <path d="M12 2.5c.7 5.3 3.2 7.8 9.5 9.5-6.3 1.7-8.8 4.2-9.5 9.5-.7-5.3-3.2-7.8-9.5-9.5 6.3-1.7 8.8-4.2 9.5-9.5Z" />,
  blend: (
    <>
      <circle cx="9" cy="9" r="6" />
      <circle cx="15" cy="15" r="6" />
    </>
  ),
  transition: (
    <>
      <rect x="3" y="5" width="7" height="14" rx="1" />
      <rect x="14" y="5" width="7" height="14" rx="1" />
      <path d="m10 12 4 0M12 10l2 2-2 2" />
    </>
  ),
  gif: (
    <>
      {/* Letters 6 units tall, so they read at tab size. */}
      <rect x="2" y="4" width="20" height="16" rx="2" />
      <path d="M9.5 9H8a2.5 2.5 0 0 0-2.5 2.5v1A2.5 2.5 0 0 0 8 15h1.5v-3H8M12.5 9v6M15.5 15V9h3M15.5 12h2.5" />
    </>
  ),
  lock: (
    <>
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </>
  ),
  unlock: (
    <>
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 7.6-1.7" />
    </>
  ),
  more: (
    <>
      <circle cx="5" cy="12" r="1" fill="currentColor" />
      <circle cx="12" cy="12" r="1" fill="currentColor" />
      <circle cx="19" cy="12" r="1" fill="currentColor" />
    </>
  ),
  clipboard: (
    <>
      <rect x="8" y="2" width="8" height="4" rx="1" />
      <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
    </>
  ),
  snowflake: <path d="M12 2v20M4.9 7l14.2 10M4.9 17 19.1 7M9 4l3 2 3-2M9 20l3-2 3 2" />,
  crop: <path d="M6 2v14a2 2 0 0 0 2 2h14M18 22V8a2 2 0 0 0-2-2H2" />,
  // Image editor tools: the move arrow and the hand that pans the picture.
  pointer: <path d="m5 3 14 8-6 2-2 6L5 3Z" />,
  hand: <path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12M11 11.5v-8a1.5 1.5 0 0 1 3 0V12M14 11.5V5.5a1.5 1.5 0 0 1 3 0V14M8 13V10a1.5 1.5 0 0 0-3 0v4a7 7 0 0 0 7 7h1a7 7 0 0 0 4-1.5 6 6 0 0 0 2-4.5V9.5a1.5 1.5 0 0 0-3 0" />,
  eyedropper: <path d="m2 22 1-1h3l9-9M3 21v-3l9-9M15 6l3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3l.4.4Z" />,
  flip: <path d="M12 3v18M8 7l-5 5 5 5V7ZM16 7l5 5-5 5V7Z" />,
  // Painting tools.
  brush: <path d="m11 10 3 3M6.5 21A3.5 3.5 0 1 0 3 17.5a2.62 2.62 0 0 1-.708 1.792A1 1 0 0 0 3 21zM9.969 17.031 21.378 5.624a1 1 0 0 0-3.002-3.002L6.967 14.031" />,
  eraser: <path d="M21 21H8a2 2 0 0 1-1.42-.587l-3.994-3.999a2 2 0 0 1 0-2.828l10-10a2 2 0 0 1 2.829 0l5.999 6a2 2 0 0 1 0 2.828L12.834 21M5.082 11.09l8.828 8.828" />,
  // Clone stamp: a rubber stamp.
  stamp: <path d="M5 21h14M5 17h14a1 1 0 0 0 1-1v-1.5A2.5 2.5 0 0 0 17.5 12h-11A2.5 2.5 0 0 0 4 14.5V16a1 1 0 0 0 1 1ZM10 12V9c0-1.5-1-2-1-4a3 3 0 0 1 6 0c0 2-1 2.5-1 4v3" />,
  // Blur, Sharpen and Smudge: a drop, a point, a finger.
  drop: <path d="M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7Z" />,
  sharpen: <path d="M12 2 7 21h10L12 2ZM9.5 12h5" />,
  smudge: <path d="M10 13V4.5a1.5 1.5 0 0 1 3 0V12M13 11.5V10a1.5 1.5 0 0 1 3 0v2M16 11.5a1.5 1.5 0 0 1 3 0V15a7 7 0 0 1-7 7h-1.5a6 6 0 0 1-4.6-2.2L3.4 16.7a1.6 1.6 0 0 1 2.5-2L8 17V13a1 1 0 0 1 2 0" />,
  // Remove brush: a line drawn round something, crossed out.
  remove: (
    <>
      <circle cx="12" cy="12" r="9.5" strokeDasharray="4.2 3.26" />
      <path d="m8.5 8.5 7 7M15.5 8.5l-7 7" />
    </>
  ),
  // Spot healing: a sticking plaster, turned.
  heal: <path d="M4.2 14.4 14.4 4.2a3.5 3.5 0 0 1 5 5L9.2 19.4a3.5 3.5 0 0 1-5-5ZM9 9.6l5.4 5.4M11.3 11.3h.01M12.7 12.7h.01M11.3 12.7h.01M12.7 11.3h.01" />,
  bucket: <path d="m19 11-8-8-8.6 8.6a2 2 0 0 0 0 2.8l5.2 5.2c.8.8 2 .8 2.8 0L19 11ZM5 2l5 5M2 13h15M22 20a2 2 0 1 1-4 0c0-1.6 1.7-2.4 2-4 .3 1.6 2 2.4 2 4Z" />,
  gradient: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="1" />
      <path d="M8 5v14M12 5v14M15 5v14M17.5 5v14M19.5 5v14" />
    </>
  ),
  // Image editor adjustment layer: a circle, half filled.
  adjustment: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 3a9 9 0 0 1 0 18Z" fill="currentColor" />
    </>
  ),
  // Selection tools.
  marquee: <path d="M4 7V4h3M10 4h4M17 4h3v3M20 10v4M20 17v3h-3M14 20h-4M7 20H4v-3M4 14v-4" />,
  ellipse: <path d="M12 4a8 8 0 0 1 3 .6M18.4 7a8 8 0 0 1 1.6 5M19.4 15a8 8 0 0 1-4.4 4.4M12 20a8 8 0 0 1-3-.6M5.6 17A8 8 0 0 1 4 12M4.6 9A8 8 0 0 1 9 4.6" />,
  lasso: <path d="M7 22a5 5 0 0 1-2-4M3.3 14A6.6 6.6 0 0 1 2 10c0-4.4 4.5-8 10-8s10 3.6 10 8-4.5 8-10 8a12 12 0 0 1-5-1M5 18a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z" />,
  polygon: <path d="M3 9 9 3l8 3 4 9-7 6-9-3-2-9ZM3 9h.01M9 3h.01M17 6h.01M21 15h.01M14 21h.01M5 18h.01" />,
  motion: (
    <>
      <rect x="10" y="6" width="11" height="12" rx="1.5" />
      <path d="M4 8h2.5M2 12h4.5M4 16h2.5" />
    </>
  ),
  mask: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <circle cx="12" cy="12" r="5" />
    </>
  ),
} as const;

export type IconName = keyof typeof paths;

interface IconProps {
  name: IconName;
  size?: number;
  className?: string;
}

// Plain values only, so an icon whose name and size stay the same isn't drawn again when its parent is.
export const Icon = memo(function Icon({ name, size = 16, className }: IconProps) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[name]}
    </svg>
  );
});
