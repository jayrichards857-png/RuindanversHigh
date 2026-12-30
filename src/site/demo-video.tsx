"use client";
import { useEffect, useRef } from "react";
import { assetHref } from "./links";
import type { DemoVideo } from "./videos";

/**
 * A demo video. It has no sound, starts when it scrolls into view and loops.
 * It stays still for people whose device asks for less motion, and once
 * somebody presses pause it doesn't start again by itself.
 */
export function VideoFigure({ video }: { video: DemoVideo }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let mayStart = true;
    const seen = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          if (mayStart) void el.play().catch(() => {}); // a browser may refuse; the play button still works
        } else {
          // Scrolled away: only a video that was running starts again later.
          mayStart = !el.paused || el.played.length === 0;
          el.pause();
        }
      },
      { threshold: 0.4 },
    );
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  return (
    <figure>
      <video
        ref={ref}
        className="block h-auto w-full rounded-2xl border border-line-strong bg-navy-950 shadow-[0_24px_60px_-28px_rgba(10,26,58,0.45)]"
        src={assetHref(`videos/${video.file}.mp4`)}
        poster={assetHref(`videos/${video.file}.jpg`)}
        width={video.width}
        height={video.height}
        aria-label={`${video.title}. ${video.body}`}
        controls
        muted
        loop
        playsInline
        preload="none"
      />
      <figcaption className="mt-4">
        <h3 className="font-semibold text-ink">
          {video.title} <span className="font-normal text-ink-3">({video.seconds} seconds, no sound)</span>
        </h3>
        <p className="mt-1 text-[15px] leading-relaxed text-ink-2">{video.body}</p>
      </figcaption>
    </figure>
  );
}
