/**
 * The demo videos on the home page. To add one: put the .mp4 (H.264, so every
 * browser can play it) and a still picture (.jpg) with the same name in
 * public/videos/, add a line here, and name the source in
 * public/videos/NOTICE.txt. Everything in public/ can be seen by anyone, so
 * only add footage you are allowed to show in public.
 */
export type DemoVideo = { file: string; title: string; seconds: number; width: number; height: number; body: string };

export const DEMO_VIDEOS: DemoVideo[] = [
  {
    file: "two-way-traffic",
    title: "Two people pass at a doorway",
    seconds: 10,
    width: 1280,
    height: 720,
    body: "One goes in while the other comes out. Each crossing of the yellow line is counted in the right direction: 1 entry, 1 exit.",
  },
  {
    file: "doorway-flow",
    title: "Someone comes out, then goes back in",
    seconds: 16,
    width: 1280,
    height: 720,
    body: "Other people walk past, but only the one who uses the doorway is counted there: 1 exit, then 1 entry.",
  },
];
