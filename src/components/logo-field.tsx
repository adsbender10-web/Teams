"use client";

import { ImageUp } from "lucide-react";
import { useId, useRef, useState } from "react";
import { LOGO_SIZE, MAX_LOGO_BYTES } from "@/lib/brand";
import { button, cx } from "./ui";

type Picked = { data: string; light: boolean };

/** Reads the picture on this device and makes a small PNG of it, so nothing big or unusual is ever sent. */
async function prepare(file: File): Promise<Picked> {
  const url = URL.createObjectURL(file);
  try {
    const picture = new Image();
    picture.src = url;
    await picture.decode();
    const [w, h] = [picture.naturalWidth || LOGO_SIZE.width, picture.naturalHeight || LOGO_SIZE.height];
    const fit = Math.min(file.type === "image/svg+xml" ? Infinity : 1, 1600 / Math.max(w, h));
    const whole = draw(picture, null, w * fit, h * fit);
    const [x, y, width, height] = content(whole);
    for (let scale = Math.min(1, LOGO_SIZE.width / width, LOGO_SIZE.height / height); scale > 0.02; scale *= 0.8) {
      const small = draw(whole, [x, y, width, height], width * scale, height * scale);
      const data = small.toDataURL("image/png");
      if (data.length < MAX_LOGO_BYTES * 1.3) return { data, light: isLight(small) };
    }
    throw new Error("Too detailed");
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** `part` is the piece of it to draw. Chrome draws nothing when given one for an SVG that doesn’t say how big it is, so null means all of it. */
function draw(from: CanvasImageSource, part: [number, number, number, number] | null, width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.floor(width));
  canvas.height = Math.max(1, Math.floor(height));
  const pen = canvas.getContext("2d")!;
  pen.imageSmoothingQuality = "high";
  if (part) pen.drawImage(from, ...part, 0, 0, canvas.width, canvas.height);
  else pen.drawImage(from, 0, 0, canvas.width, canvas.height);
  return canvas;
}
const pixels = (canvas: HTMLCanvasElement) => canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;

/** Many logos come with a wide empty edge, which would leave the logo itself tiny. Only see-through and white edges are cut off. */
function content(canvas: HTMLCanvasElement): [number, number, number, number] {
  const { width, height } = canvas;
  const data = pixels(canvas);
  const onWhite = data[3]! > 244; // The corner is filled in, so white around the logo is only paper.
  const empty = (i: number) => data[i + 3]! < 12 || (onWhite && data[i]! > 244 && data[i + 1]! > 244 && data[i + 2]! > 244);
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (empty((y * width + x) * 4)) continue;
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  if (right < 0) throw new Error("Nothing to see");
  return [left, top, right - left + 1, bottom - top + 1];
}

/** A pale logo on a see-through background was made for a dark page, and can't be seen on white. */
function isLight(canvas: HTMLCanvasElement): boolean {
  const data = pixels(canvas);
  let [shown, bright] = [0, 0];
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3]! / 255;
    shown += alpha;
    bright += alpha * (0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!) / 255;
  }
  return shown > 0 && shown < (data.length / 4) * 0.97 && bright / shown > 0.8;
}

/** Choosing a logo inside a form. It's saved with the rest of the form. */
export function LogoField({ label, hint }: { label: string; hint: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [state, setState] = useState<"idle" | "reading" | "failed">("idle");
  const id = useId();

  async function choose(file: File) {
    setState("reading");
    try {
      setPicked(await prepare(file));
      setState("idle");
    } catch {
      setPicked(null);
      setState("failed");
    }
  }

  return (
    <div role="group" aria-labelledby={id}>
      <p id={id} className="mb-1.5 font-medium">{label}</p>
      <input type="hidden" name="logo" value={picked?.data ?? ""} />
      <input type="hidden" name="logoLight" value={picked?.light ? "yes" : ""} />
      <input ref={input} type="file" hidden accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif" aria-label={label}
        onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void choose(file); }} />
      {picked && <div className={cx("mb-3 flex h-28 items-center justify-center rounded-md border border-edge p-4", picked.light ? "bg-pine" : "bg-white")}><img src={picked.data} alt="Your logo" className="max-h-full max-w-full object-contain" /></div>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={state === "reading"} onClick={() => input.current?.click()} className={button()}><ImageUp />{picked ? "Choose another" : "Choose a picture"}</button>
        {picked && <button type="button" onClick={() => setPicked(null)} className={button("quiet")}>Take it off</button>}
      </div>
      <p aria-live="polite" className={cx("mt-1.5 text-[0.8125rem]", state === "failed" ? "text-alert" : "text-muted")}>{state === "failed" ? "That picture can’t be used. Try a PNG or JPG." : hint}</p>
    </div>
  );
}
