import type { MetadataRoute } from "next";

/** Lets people add the website to their phone's home screen, where it opens like an app. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "7DOT Teams",
    short_name: "7DOT Teams",
    start_url: "/",
    display: "standalone",
    background_color: "#103a30",
    theme_color: "#103a30",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
