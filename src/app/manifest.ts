import type { MetadataRoute } from "next";
import { PLATFORM } from "@/lib/brand";

/** Lets people add the website to their phone's home screen, where it opens like an app. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: PLATFORM,
    short_name: PLATFORM,
    start_url: "/",
    display: "standalone",
    background_color: "#e6ece8",
    theme_color: "#e6ece8",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
