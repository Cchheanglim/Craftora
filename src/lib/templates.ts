import { applyEdit } from "../project/actions";
import { placeAt, share } from "../project/layerBox";
import { newImageProject, textFontFace, type MediaItem, type Project, type TextFont } from "../project/model";
import { SHAPES, type ShapeId } from "../project/shapes";
import { cellCrop } from "./collage";
import { sampleCanvas, type SampleId } from "./samples";

/**
 * Templates (the Templates tool, and the New image window): ready-made designs drawn by us, kept as data. Each one is
 * photo spots (a made-up sample photo until yours goes in), shapes and text in boxes on the picture, coloured by role,
 * so picking another of its colour sets recolours the whole design (`recolour`).
 */
export const TEMPLATE_KINDS = ["Social", "Print", "Shop", "Wallpapers"] as const;
export type TemplateKind = (typeof TEMPLATE_KINDS)[number];

/** bg: the picture's background; ink: the main text; accent: what stands out; on: text on the accent; soft: quiet blocks. */
export type Role = "bg" | "ink" | "accent" | "on" | "soft";
export type Palette = { name: string } & Record<Role, string>;

const P = {
  cream: { name: "Cream", bg: "#f6efe4", ink: "#2b2622", accent: "#d9643a", on: "#ffffff", soft: "#eadcc8" },
  navy: { name: "Navy", bg: "#14213d", ink: "#ffffff", accent: "#fca311", on: "#14213d", soft: "#23365f" },
  mint: { name: "Mint", bg: "#e6f3ee", ink: "#133b32", accent: "#1f8a70", on: "#ffffff", soft: "#c4e4d6" },
  blush: { name: "Blush", bg: "#fbecea", ink: "#3b2a2d", accent: "#d94f70", on: "#ffffff", soft: "#f4cdd3" },
  black: { name: "Black", bg: "#121212", ink: "#ffffff", accent: "#ffd23f", on: "#121212", soft: "#2b2b2b" },
  sky: { name: "Sky", bg: "#eaf2fb", ink: "#11294a", accent: "#2f6fe0", on: "#ffffff", soft: "#cddff5" },
  forest: { name: "Forest", bg: "#1e3a2f", ink: "#f4efe1", accent: "#e9b949", on: "#1e3a2f", soft: "#2d5244" },
  sun: { name: "Sun", bg: "#ffd23f", ink: "#1b1b1b", accent: "#e4572e", on: "#ffffff", soft: "#ffe47e" },
  // Quiet magazine colours that sit with the studio photos (all light but Cocoa, whose text is light).
  linen: { name: "Linen", bg: "#efe7dc", ink: "#2a231e", accent: "#9c5a2c", on: "#ffffff", soft: "#e4d8c8" },
  stone: { name: "Stone", bg: "#e6e3dd", ink: "#22211e", accent: "#6d6658", on: "#ffffff", soft: "#d8d3ca" },
  sage: { name: "Sage", bg: "#e5e7dd", ink: "#232a20", accent: "#5f6f4f", on: "#ffffff", soft: "#d3d8c6" },
  rose: { name: "Rose", bg: "#f1e6e1", ink: "#2d2222", accent: "#a8584f", on: "#ffffff", soft: "#e6d4cd" },
  cocoa: { name: "Cocoa", bg: "#2b231e", ink: "#f2ebe1", accent: "#d6a46a", on: "#2b231e", soft: "#3a2f28" },
} satisfies Record<string, Palette>;

/** Left, top, width, height: shares of the picture's width (left, width) and height (top, height). */
type Box = readonly [number, number, number, number];

export type TemplateItem =
  /** A photo spot: `round` corners (a share of its shorter side) or a `circle` (a square box). */
  | { photo: SampleId; box: Box; round?: number; circle?: boolean }
  /** A shape stretched over its box; "line": a bar as thick as the box is tall (a line with round ends, as the app draws). */
  | { shape: ShapeId; box: Box; fill: Role; outline?: number; angle?: number; opacity?: number }
  /** Text in a box `at` (left, top, width), lines centred in it unless `align`; `size`: letter height, a share of the
   *  picture's height; `leading` in letter heights (1.15 when absent). */
  | { text: string; at: readonly [number, number, number]; size: number; colour: Role; font?: TextFont; align?: "left" | "right"; spacing?: number; leading?: number };

export interface Template {
  id: string;
  kind: TemplateKind;
  label: string;
  width: number;
  height: number;
  /** Its colour sets, the first one picked at the start. */
  palettes: readonly Palette[];
  /** Bottom first. */
  items: readonly TemplateItem[];
}

const T = (id: string, kind: TemplateKind, label: string, width: number, height: number, palettes: Palette[], items: TemplateItem[]): Template => ({ id, kind, label, width, height, palettes, items });

export const TEMPLATES: readonly Template[] = [
  // Social: one made-up skin care brand, MAREN, photographed in our own 3D studio (rendered in Blender).
  T("big-sale", "Social", "Big sale", 1080, 1080, [P.linen, P.stone, P.sage, P.rose, P.cocoa], [
    { photo: "social-sale", box: [0.5, 0, 0.5, 1] },
    { text: "MAREN  ·  WINTER EDIT", at: [0.07, 0.1, 0.4], size: 0.022, font: "inter", colour: "accent", align: "left", spacing: 0.22 },
    { text: "30% off\nevery\nserum", at: [0.07, 0.17, 0.4], size: 0.1, font: "dm-serif-display", colour: "ink", align: "left", leading: 1.02 },
    { shape: "line", box: [0.07, 0.535, 0.08, 0.005], fill: "accent" },
    { text: "Glow serum, night cream\nand cleansing milk, until\n24 December.", at: [0.07, 0.57, 0.4], size: 0.027, font: "inter", colour: "ink", align: "left", leading: 1.5 },
    { shape: "rect", box: [0.07, 0.79, 0.27, 0.075], fill: "accent" },
    { text: "SHOP THE EDIT", at: [0.07, 0.8155, 0.27], size: 0.021, font: "inter", colour: "on", spacing: 0.18 },
  ]),
  T("quote", "Social", "Quote", 1080, 1080, [P.linen, P.stone, P.sage, P.rose], [
    { photo: "social-quote", box: [0, 0, 1, 1] },
    { text: "“", at: [0.1, 0.14, 0.8], size: 0.16, font: "instrument-serif", colour: "accent", leading: 1 },
    { text: "Skin care is ten quiet\nminutes that belong\nonly to you.", at: [0.08, 0.3, 0.84], size: 0.066, font: "instrument-serif", colour: "ink", leading: 1.18 },
    { text: "ANA REYES, FOUNDER OF MAREN", at: [0.1, 0.6, 0.8], size: 0.02, font: "inter", colour: "ink", spacing: 0.22 },
  ]),
  T("story-post", "Social", "New post story", 1080, 1920, [P.linen, P.stone, P.sage, P.rose, P.cocoa], [
    { photo: "social-story", box: [0, 0, 1, 0.6] },
    { text: "NEW IN", at: [0.08, 0.64, 0.84], size: 0.014, font: "inter", colour: "accent", align: "left", spacing: 0.25 },
    { text: "Cleansing milk", at: [0.08, 0.665, 0.84], size: 0.052, font: "dm-serif-display", colour: "ink", align: "left" },
    { text: "A soft wash for morning and night,\nwith oat and rice water. 200 ml.", at: [0.08, 0.735, 0.84], size: 0.018, font: "inter", colour: "ink", align: "left", leading: 1.55 },
    { shape: "rect", box: [0.08, 0.83, 0.36, 0.042], fill: "accent" },
    { text: "SHOP NOW", at: [0.08, 0.8455, 0.36], size: 0.0135, font: "inter", colour: "on", spacing: 0.22 },
    { text: "maren.example", at: [0.08, 0.925, 0.84], size: 0.014, font: "inter", colour: "ink", align: "left" },
  ]),
  T("thumbnail", "Social", "Video thumbnail", 1280, 720, [P.linen, P.stone, P.sage, P.rose, P.cocoa], [
    { photo: "social-thumb", box: [0.42, 0, 0.58, 1] },
    { text: "MORNING ROUTINE", at: [0.055, 0.16, 0.34], size: 0.03, font: "inter", colour: "accent", align: "left", spacing: 0.22 },
    { text: "My five-\nminute skin\ncare routine", at: [0.055, 0.24, 0.36], size: 0.105, font: "dm-serif-display", colour: "ink", align: "left", leading: 1.02 },
    { shape: "line", box: [0.055, 0.66, 0.05, 0.007], fill: "accent" },
    { text: "Three steps, no fuss", at: [0.055, 0.71, 0.36], size: 0.06, font: "instrument-serif", colour: "ink", align: "left" },
  ]),
  T("giveaway", "Social", "Giveaway", 1080, 1350, [P.linen, P.stone, P.sage, P.rose, P.cocoa], [
    { photo: "social-giveaway", box: [0.06, 0.05, 0.88, 0.6], round: 0.02 },
    { text: "GIVEAWAY", at: [0.06, 0.69, 0.88], size: 0.017, font: "inter", colour: "accent", align: "left", spacing: 0.25 },
    { text: "Win the whole\nwinter set", at: [0.06, 0.718, 0.88], size: 0.056, font: "dm-serif-display", colour: "ink", align: "left", leading: 1.05 },
    { text: "Follow us, like this post and tag a friend.\nWinner picked on 20 December.", at: [0.06, 0.86, 0.88], size: 0.019, font: "inter", colour: "ink", align: "left", leading: 1.55 },
  ]),
  T("cover", "Social", "Page cover", 1640, 624, [P.linen, P.stone, P.sage, P.rose, P.cocoa], [
    { photo: "social-cover", box: [0.5, 0, 0.5, 1] },
    { text: "MAREN", at: [0.07, 0.17, 0.38], size: 0.1, font: "dm-serif-display", colour: "ink", align: "left", spacing: 0.25 },
    { shape: "line", box: [0.07, 0.36, 0.04, 0.009], fill: "accent" },
    { text: "Small-batch skin care,\nmade slowly in Lisbon.", at: [0.07, 0.43, 0.4], size: 0.085, font: "instrument-serif", colour: "ink", align: "left", leading: 1.15 },
    { text: "New every season  ·  maren.example", at: [0.07, 0.8, 0.4], size: 0.038, font: "inter", colour: "accent", align: "left" },
  ]),
  // Print
  T("poster", "Print", "Event poster", 1800, 2400, [P.black, P.navy, P.sun, P.blush], [
    { photo: "city", box: [0, 0, 1, 0.62] },
    { text: "LIVE\nTONIGHT", at: [0.06, 0.645, 0.88], size: 0.12, font: "bebas-neue", colour: "ink", align: "left", leading: 0.95 },
    { text: "FRIDAY 14 MARCH, 8 PM\nTHE OLD HALL, MAIN STREET", at: [0.06, 0.885, 0.6], size: 0.022, font: "poppins-bold", colour: "ink", align: "left", leading: 1.4 },
    { shape: "circle", box: [0.7, 0.8, 0.24, 0.18], fill: "accent" },
    { text: "FREE\nENTRY", at: [0.7, 0.862, 0.24], size: 0.028, font: "bebas-neue", colour: "on", leading: 1 },
  ]),
  T("flyer", "Print", "Workshop flyer", 1748, 2480, [P.cream, P.mint, P.sky, P.blush, P.forest], [
    { shape: "rect", box: [0, 0, 1, 0.08], fill: "accent" },
    { text: "COMMUNITY WORKSHOP", at: [0.08, 0.0274, 0.84], size: 0.022, font: "poppins-bold", colour: "on", spacing: 0.2 },
    { text: "Learn to\nbake bread", at: [0.08, 0.12, 0.84], size: 0.075, font: "abril-fatface", colour: "ink", align: "left", leading: 1.05 },
    { photo: "cup", box: [0.08, 0.31, 0.84, 0.4], round: 0.03 },
    { text: "Saturday 3 May, 10 am to 1 pm\nFlour, tools and coffee included", at: [0.08, 0.74, 0.84], size: 0.022, font: "lato-bold", colour: "ink", align: "left", leading: 1.45 },
    { shape: "rect", box: [0.08, 0.84, 0.84, 0.1], fill: "soft" },
    { text: "Book a place: hello@example.com", at: [0.08, 0.8762, 0.84], size: 0.024, font: "poppins-bold", colour: "ink" },
  ]),
  T("invitation", "Print", "Invitation", 1500, 2100, [P.cream, P.blush, P.mint, P.navy], [
    { shape: "rect", box: [0.06, 0.045, 0.88, 0.91], fill: "accent", outline: 0.003 },
    { text: "You're invited", at: [0.1, 0.12, 0.8], size: 0.065, font: "great-vibes", colour: "accent" },
    { text: "TO A GARDEN PARTY", at: [0.1, 0.235, 0.8], size: 0.022, font: "poppins-bold", colour: "ink", spacing: 0.25 },
    { photo: "meadow", box: [0.25, 0.3, 0.5, 0.357], circle: true },
    { text: "SATURDAY 21 JUNE\nFROM 4 PM", at: [0.1, 0.7, 0.8], size: 0.026, font: "abril-fatface", colour: "ink", leading: 1.4 },
    { text: "12 Rose Lane, Springfield", at: [0.1, 0.79, 0.8], size: 0.018, font: "lato-bold", colour: "ink" },
    { text: "Please reply by 1 June", at: [0.1, 0.845, 0.8], size: 0.03, font: "great-vibes", colour: "accent" },
  ]),
  T("business-card", "Print", "Business card", 1050, 600, [P.navy, P.cream, P.forest, P.black, P.blush], [
    { shape: "rect", box: [0, 0, 0.36, 1], fill: "accent" },
    { text: "AB", at: [0, 0.3735, 0.36], size: 0.22, font: "abril-fatface", colour: "on", leading: 1.15 },
    { text: "Alex Brown", at: [0.42, 0.2, 0.54], size: 0.1, font: "abril-fatface", colour: "ink", align: "left" },
    { text: "PHOTOGRAPHER", at: [0.42, 0.34, 0.54], size: 0.04, font: "poppins-bold", colour: "accent", align: "left", spacing: 0.2 },
    { shape: "line", box: [0.42, 0.46, 0.08, 0.008], fill: "accent" },
    { text: "+1 555 0100\nalex@example.com\nexample.com", at: [0.42, 0.54, 0.54], size: 0.045, font: "lato-bold", colour: "ink", align: "left", leading: 1.45 },
  ]),
  T("thank-you", "Print", "Thank-you card", 2100, 1500, [P.cream, P.blush, P.mint, P.sky], [
    { photo: "meadow", box: [0, 0, 0.5, 1] },
    { text: "Thank\nyou", at: [0.55, 0.16, 0.4], size: 0.16, font: "great-vibes", colour: "accent", leading: 0.95 },
    { shape: "line", box: [0.7, 0.52, 0.1, 0.004], fill: "accent" },
    { text: "for being part of\nour special day", at: [0.55, 0.58, 0.4], size: 0.035, font: "lato-bold", colour: "ink", leading: 1.4 },
    { text: "SAM & JO", at: [0.55, 0.79, 0.4], size: 0.025, font: "poppins-bold", colour: "ink", spacing: 0.25 },
  ]),
  T("menu", "Print", "Cafe menu", 1748, 2480, [P.cream, P.forest, P.navy, P.blush], [
    { text: "Corner Cafe", at: [0.08, 0.05, 0.84], size: 0.06, font: "lobster", colour: "accent" },
    { text: "TODAY'S MENU", at: [0.08, 0.135, 0.84], size: 0.02, font: "poppins-bold", colour: "ink", spacing: 0.3 },
    { photo: "cup", box: [0.08, 0.18, 0.84, 0.25], round: 0.03 },
    { text: "COFFEE", at: [0.08, 0.47, 0.84], size: 0.022, font: "poppins-bold", colour: "accent", align: "left", spacing: 0.2 },
    { text: "Espresso\nFlat white\nCappuccino\nIced latte", at: [0.08, 0.51, 0.6], size: 0.024, font: "lato-bold", colour: "ink", align: "left", leading: 1.6 },
    { text: "3.00\n3.80\n3.80\n4.20", at: [0.68, 0.51, 0.24], size: 0.024, font: "lato-bold", colour: "ink", align: "right", leading: 1.6 },
    { text: "BREAKFAST", at: [0.08, 0.7, 0.84], size: 0.022, font: "poppins-bold", colour: "accent", align: "left", spacing: 0.2 },
    { text: "Toast and jam\nGranola bowl\nEggs on toast", at: [0.08, 0.74, 0.6], size: 0.024, font: "lato-bold", colour: "ink", align: "left", leading: 1.6 },
    { text: "4.50\n6.00\n7.50", at: [0.68, 0.74, 0.24], size: 0.024, font: "lato-bold", colour: "ink", align: "right", leading: 1.6 },
    { shape: "line", box: [0.08, 0.89, 0.84, 0.003], fill: "accent" },
    { text: "Open every day, 7 am to 4 pm", at: [0.08, 0.91, 0.84], size: 0.02, font: "lato-bold", colour: "ink" },
  ]),
  // Shop
  T("product", "Shop", "Product card", 1080, 1080, [P.cream, P.blush, P.mint, P.navy], [
    { photo: "bottle", box: [0, 0, 1, 1] },
    { shape: "rect", box: [0.06, 0.71, 0.5, 0.23], fill: "bg" },
    { text: "Rose face oil", at: [0.09, 0.735, 0.44], size: 0.045, font: "abril-fatface", colour: "ink", align: "left" },
    { text: "30 ml, for every skin", at: [0.09, 0.805, 0.44], size: 0.024, font: "lato-bold", colour: "ink", align: "left" },
    { text: "$24", at: [0.09, 0.855, 0.44], size: 0.045, font: "poppins-bold", colour: "accent", align: "left" },
    { shape: "circle", box: [0.76, 0.06, 0.18, 0.18], fill: "accent" },
    { text: "NEW", at: [0.76, 0.127, 0.18], size: 0.04, font: "poppins-bold", colour: "on" },
  ]),
  T("new-arrival", "Shop", "New arrival", 1080, 1350, [P.cream, P.mint, P.sky, P.black], [
    { photo: "cup", box: [0, 0, 1, 0.66] },
    { text: "NEW ARRIVAL", at: [0.08, 0.695, 0.84], size: 0.022, font: "poppins-bold", colour: "accent", align: "left", spacing: 0.25 },
    { text: "The morning mug", at: [0.08, 0.73, 0.84], size: 0.065, font: "abril-fatface", colour: "ink", align: "left" },
    { text: "Hand-glazed stoneware, holds 350 ml.\nSafe in the dishwasher.", at: [0.08, 0.82, 0.84], size: 0.022, font: "lato-bold", colour: "ink", align: "left", leading: 1.45 },
    { shape: "rect", box: [0.08, 0.905, 0.36, 0.06], fill: "accent" },
    { text: "SHOP NOW", at: [0.08, 0.9212, 0.36], size: 0.024, font: "poppins-bold", colour: "on", spacing: 0.15 },
    { text: "$18", at: [0.56, 0.909, 0.36], size: 0.045, font: "poppins-bold", colour: "ink", align: "right" },
  ]),
  T("sale-banner", "Shop", "Sale banner", 1920, 600, [P.sun, P.sky, P.blush, P.black, P.mint], [
    { photo: "beach", box: [0.42, 0, 0.58, 1] },
    { shape: "rect", box: [0, 0, 0.42, 1], fill: "accent" },
    { text: "SUMMER\nSALE", at: [0.04, 0.12, 0.34], size: 0.3, font: "anton", colour: "on", align: "left", leading: 0.92 },
    { text: "UP TO 50% OFF", at: [0.04, 0.76, 0.34], size: 0.09, font: "bebas-neue", colour: "on", align: "left", spacing: 0.05 },
    { shape: "rect", box: [0.62, 0.28, 0.3, 0.44], fill: "bg" },
    { text: "Free delivery\non orders over $40", at: [0.63, 0.428, 0.28], size: 0.06, font: "abril-fatface", colour: "ink", leading: 1.2 },
  ]),
  T("coupon", "Shop", "Gift voucher", 1600, 800, [P.cream, P.mint, P.blush, P.navy, P.sun], [
    { shape: "rect", box: [0.04, 0.08, 0.92, 0.84], fill: "soft" },
    { shape: "rect", box: [0.04, 0.08, 0.3, 0.84], fill: "accent" },
    { text: "20%\nOFF", at: [0.04, 0.31, 0.3], size: 0.2, font: "anton", colour: "on", leading: 0.95 },
    { text: "GIFT VOUCHER", at: [0.4, 0.19, 0.52], size: 0.04, font: "poppins-bold", colour: "accent", align: "left", spacing: 0.25 },
    { text: "Your next order\nis on us", at: [0.4, 0.28, 0.52], size: 0.1, font: "abril-fatface", colour: "ink", align: "left", leading: 1.05 },
    { text: "Use code HELLO20 at checkout.\nGood until 31 December.", at: [0.4, 0.6, 0.52], size: 0.04, font: "lato-bold", colour: "ink", align: "left", leading: 1.45 },
  ]),
  T("flash-sale", "Shop", "Flash sale story", 1080, 1920, [P.blush, P.sun, P.black, P.mint], [
    { photo: "bottle", box: [0, 0.36, 1, 0.64] },
    { text: "FLASH\nSALE", at: [0.08, 0.05, 0.84], size: 0.12, font: "anton", colour: "ink", align: "left", leading: 0.92 },
    { text: "24 HOURS ONLY", at: [0.08, 0.285, 0.84], size: 0.025, font: "poppins-bold", colour: "accent", align: "left", spacing: 0.2 },
    { shape: "circle", box: [0.62, 0.27, 0.3, 0.16875], fill: "accent" },
    { text: "-40%", at: [0.62, 0.3314, 0.3], size: 0.04, font: "anton", colour: "on" },
    { shape: "rect", box: [0.08, 0.86, 0.84, 0.07], fill: "bg" },
    { text: "SWIPE UP TO SHOP", at: [0.08, 0.8824, 0.84], size: 0.022, font: "poppins-bold", colour: "ink", spacing: 0.2 },
  ]),
  T("shop-banner", "Shop", "Shop banner", 2400, 600, [P.cream, P.mint, P.blush, P.navy], [
    { photo: "cup", box: [0.62, 0, 0.38, 1] },
    { text: "Little Clay Studio", at: [0.05, 0.2, 0.55], size: 0.2, font: "lobster", colour: "accent", align: "left" },
    { text: "HANDMADE MUGS, BOWLS AND PLATES", at: [0.05, 0.56, 0.55], size: 0.055, font: "poppins-bold", colour: "ink", align: "left", spacing: 0.15 },
    { shape: "rect", box: [0.05, 0.72, 0.06, 0.02], fill: "accent" },
  ]),
  // Wallpapers
  T("climb", "Wallpapers", "Mountain quote (phone)", 1080, 1920, [P.cream, P.sky, P.blush, P.mint], [
    { photo: "mountains", box: [0, 0, 1, 1] },
    { text: "Keep\nclimbing", at: [0.1, 0.15, 0.8], size: 0.06, font: "abril-fatface", colour: "ink", leading: 1.05 },
    { shape: "line", box: [0.45, 0.3, 0.1, 0.004], fill: "accent" },
  ]),
  T("shapes", "Wallpapers", "Shapes (desktop)", 1920, 1080, [P.cream, P.navy, P.mint, P.blush, P.forest], [
    { shape: "circle", box: [-0.08, -0.2, 0.35, 0.6222], fill: "soft" },
    { shape: "circle", box: [0.62, 0.18, 0.45, 0.8], fill: "accent" },
    { shape: "ring", box: [0.3, 0.12, 0.12, 0.2133], fill: "accent" },
    { shape: "line", box: [0.12, 0.66, 0.22, 0.012], fill: "ink" },
    { shape: "plus", box: [0.5, 0.7, 0.04, 0.0711], fill: "ink" },
  ]),
  T("be-kind", "Wallpapers", "Big words (phone)", 1080, 1920, [P.cream, P.blush, P.mint, P.sun, P.black], [
    { shape: "rect", box: [0, 0.55, 1, 0.45], fill: "soft" },
    { text: "be\nkind", at: [0.08, 0.2, 0.84], size: 0.17, font: "abril-fatface", colour: "ink", align: "left", leading: 0.9 },
    { shape: "circle", box: [0.62, 0.62, 0.26, 0.1463], fill: "accent" },
  ]),
  T("sunset", "Wallpapers", "Sunset (desktop)", 1920, 1080, [P.sun, P.cream, P.blush, P.navy, P.forest], [
    { shape: "circle", box: [0.36, 0.3, 0.28, 0.4978], fill: "accent" },
    { shape: "rect", box: [0, 0.62, 1, 0.38], fill: "soft" },
    { shape: "line", box: [0.3, 0.7, 0.4, 0.012], fill: "accent", opacity: 0.6 },
    { shape: "line", box: [0.36, 0.75, 0.28, 0.012], fill: "accent", opacity: 0.45 },
    { shape: "line", box: [0.42, 0.8, 0.16, 0.012], fill: "accent", opacity: 0.3 },
  ]),
  T("slow-down", "Wallpapers", "Beach (desktop)", 1920, 1080, [P.cream, P.sky, P.blush, P.mint], [
    { photo: "beach", box: [0, 0, 1, 1] },
    { text: "Slow down", at: [0.06, 0.08, 0.5], size: 0.09, font: "pacifico", colour: "ink", align: "left" },
    { shape: "line", box: [0.06, 0.24, 0.08, 0.008], fill: "accent" },
  ]),
  T("rainbow", "Wallpapers", "Rainbow (phone)", 1080, 1920, [P.cream, P.blush, P.mint, P.sky, P.forest], [
    { shape: "semicircle", box: [0.08, 0.3458, 0.84, 0.4725], fill: "accent" },
    { shape: "semicircle", box: [0.18, 0.43, 0.64, 0.36], fill: "soft" },
    { shape: "semicircle", box: [0.28, 0.5144, 0.44, 0.2475], fill: "ink" },
    { shape: "semicircle", box: [0.38, 0.5988, 0.24, 0.135], fill: "bg" },
    { text: "good things take time", at: [0.1, 0.76, 0.8], size: 0.022, font: "poppins-bold", colour: "ink", spacing: 0.15 },
  ]),
];

/** A photo spot's box in pixels on its template's picture. */
export const spotBox = (box: Box, W: number, H: number) => ({ left: box[0] * W, top: box[1] * H, width: box[2] * W, height: box[3] * H });

/**
 * A line shape's box for a bar `box` (its thickness the box's height): the line's ends pulled in by half its thickness
 * (its round ends reach that far), the box kept tall enough for a shape (1:20) round the line's middle.
 */
export function lineBox(box: Box, W: number, H: number) {
  const thick = box[3] * H;
  const length = Math.max(1, box[2] * W - thick);
  const height = Math.max(thick, length * 0.06);
  return { left: box[0] * W + thick / 2, top: (box[1] + box[3] / 2) * H - height / 2, width: length, height };
}

/** The fonts a template's text uses (library fonts are fetched the first time). */
export const templateFonts = (t: Template) => [...new Set(t.items.flatMap((i) => ("text" in i && i.font ? [i.font] : [])))];

/**
 * Template `t` as a new picture in colour set `palette`: its photo spots filled with `photos` (in order: each photo's
 * media and its own width / height; `masks[i]` a round or circle mask for photo `i`, from `spotMask`), its shapes and
 * text as layers, each recoloured layer's role kept (`Project.template`).
 */
export function templateProject(t: Template, palette: number, photos: readonly { item: MediaItem; aspect: number }[], masks: readonly (string | undefined)[] = []): Project {
  const { width: W, height: H } = t;
  const pal = t.palettes[palette] ?? t.palettes[0];
  let p = newImageProject(W, H, pal.bg);
  const roles: Record<string, string> = {};
  let photo = 0;
  for (const item of t.items) {
    const clipId = crypto.randomUUID();
    if ("photo" in item) {
      const { item: media, aspect } = photos[photo];
      const box = spotBox(item.box, W, H);
      p = applyEdit(p, { type: "importMedia", item: media });
      p = applyEdit(p, { type: "addClip", clipId, mediaId: media.id, at: 0 });
      const clip = p.clips.find((c) => c.id === clipId)!;
      // On top of what's there (a photo may land on the empty bottom layer).
      p = applyEdit(p, { type: "moveTrack", trackId: clip.trackId, to: 0 });
      const crop = cellCrop(aspect, box.width / box.height);
      p = applyEdit(p, { type: "updateClip", clipId, patch: { name: "Photo", crop, ...placeAt({ ...clip, crop }, aspect, W, H, box) } });
      if (masks[photo]) p = applyEdit(p, { type: "setMask", clipId, mask: masks[photo]! });
      photo++;
    } else if ("shape" in item) {
      const { left, top, width, height } = item.shape === "line" ? lineBox(item.box, W, H) : spotBox(item.box, W, H);
      p = applyEdit(p, { type: "addShape", clipId, shape: item.shape, at: 0 });
      p = applyEdit(p, {
        type: "updateClip",
        clipId,
        patch: {
          size: width / W,
          aspect: height / width,
          x: share(left, W - width, 0.5),
          y: share(top, H - height, 0.5),
          color: pal[item.fill],
          outline: item.shape === "line" ? item.box[3] : item.outline,
          rotate: item.angle,
          opacity: item.opacity,
        },
      });
      roles[clipId] = item.fill;
    } else {
      const [l, top, w] = item.at;
      const tall = item.text.split("\n").length * (item.leading ?? 1.15) * item.size;
      p = applyEdit(p, { type: "addText", clipId, at: 0, text: item.text });
      p = applyEdit(p, {
        type: "updateClip",
        clipId,
        patch: {
          color: pal[item.colour],
          font: item.font,
          size: item.size,
          wrap: w,
          align: item.align,
          spacing: item.spacing,
          leading: item.leading,
          x: share(l, 1 - w, 0.5),
          y: share(top, 1 - tall, 0.5),
          // No shadow: a design's text is plain.
          edgeSize: 0,
        },
      });
      roles[clipId] = item.colour;
    }
  }
  // Named after the template, not its first photo.
  p = applyEdit(p, { type: "renameProject", name: t.label });
  return applyEdit(p, { type: "setTemplate", template: { id: t.id, palette: t.palettes.indexOf(pal), roles } });
}

/** The picture's template, if it came from one still in the list. */
export const templateOf = (p: Project) => TEMPLATES.find((t) => t.id === p.template?.id);

/** `p` (made from a template) in that template's colour set `palette`: the background and every layer that has a role. */
export function recolour(p: Project, palette: number): Project {
  const t = templateOf(p);
  const pal = t?.palettes[palette];
  if (!t || !pal || !p.template || !p.image) return p;
  let next = applyEdit(p, { type: "setImage", patch: { background: pal.bg } });
  for (const [clipId, role] of Object.entries(p.template.roles)) {
    const colour = pal[role as Role];
    if (colour && next.clips.some((c) => c.id === clipId)) next = applyEdit(next, { type: "updateClip", clipId, patch: { color: colour } });
  }
  return applyEdit(next, { type: "setTemplate", template: { ...p.template, palette } });
}

/** A photo spot's mask (round corners or a circle; white shows) for a `w` × `h` box, as a PNG data URL; none when square. */
export function spotMask(item: TemplateItem, w: number, h: number): string | undefined {
  if (!("photo" in item) || (!item.round && !item.circle)) return undefined;
  const k = 512 / Math.max(w, h);
  const c = document.createElement("canvas");
  [c.width, c.height] = [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
  const g = c.getContext("2d")!;
  g.fillStyle = "#000";
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = "#fff";
  g.beginPath();
  if (item.circle) g.ellipse(c.width / 2, c.height / 2, c.width / 2, c.height / 2, 0, 0, Math.PI * 2);
  else g.roundRect(0, 0, c.width, c.height, Math.min(c.width, c.height) * item.round!);
  g.fill();
  return c.toDataURL("image/png");
}

/** Template `t` drawn `width` px wide in colour set `palette` (the tiles; the real picture is layers: `templateProject`). */
export function templateCanvas(t: Template, palette: number, width: number): HTMLCanvasElement {
  const pal = t.palettes[palette] ?? t.palettes[0];
  const k = width / t.width;
  const [W, H] = [t.width * k, t.height * k];
  const c = document.createElement("canvas");
  [c.width, c.height] = [Math.round(W), Math.round(H)];
  const g = c.getContext("2d")!;
  g.fillStyle = pal.bg;
  g.fillRect(0, 0, W, H);
  for (const item of t.items) {
    g.save();
    if ("photo" in item) {
      const b = spotBox(item.box, W, H);
      g.beginPath();
      if (item.circle) g.ellipse(b.left + b.width / 2, b.top + b.height / 2, b.width / 2, b.height / 2, 0, 0, Math.PI * 2);
      else g.roundRect(b.left, b.top, b.width, b.height, Math.min(b.width, b.height) * (item.round ?? 0));
      g.clip();
      g.drawImage(sampleCanvas(item.photo, b.width, b.height), b.left, b.top);
    } else if ("shape" in item) {
      const b = spotBox(item.box, W, H);
      const shape = SHAPES.find((s) => s.id === item.shape)!;
      const path = new Path2D();
      g.translate(b.left + b.width / 2, b.top + b.height / 2);
      g.rotate(((item.angle ?? 0) * Math.PI) / 180);
      path.addPath(new Path2D(shape.path), new DOMMatrix([b.width / 100, 0, 0, b.height / 100, -b.width / 2, -b.height / 2]));
      g.globalAlpha = item.opacity ?? 1;
      if (shape.line) {
        g.strokeStyle = pal[item.fill];
        g.lineWidth = item.box[3] * H;
        g.lineCap = "round";
        g.beginPath();
        g.moveTo(-b.width / 2 + g.lineWidth / 2, 0);
        g.lineTo(b.width / 2 - g.lineWidth / 2, 0);
        g.stroke();
      } else if (item.outline) {
        g.strokeStyle = pal[item.fill];
        g.lineWidth = Math.max(1, (item.outline ?? 0.01) * H);
        g.stroke(path);
      } else {
        g.fillStyle = pal[item.fill];
        g.fill(path, "evenodd");
      }
    } else {
      const face = textFontFace(item.font);
      const size = item.size * H;
      const line = (item.leading ?? 1.15) * size;
      g.font = `${face?.weight ?? 700} ${size}px ${face?.family ?? '"Segoe UI", sans-serif'}`;
      g.letterSpacing = `${(item.spacing ?? 0) * size}px`;
      g.fillStyle = pal[item.colour];
      g.textBaseline = "middle";
      g.textAlign = item.align ?? "center";
      const [l, top, w] = [item.at[0] * W, item.at[1] * H, item.at[2] * W];
      const x = item.align === "left" ? l : item.align === "right" ? l + w : l + w / 2;
      item.text.split("\n").forEach((text, i) => g.fillText(text, x, top + (i + 0.5) * line));
    }
    g.restore();
  }
  return c;
}
