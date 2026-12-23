/** Only these are ever shown inside the page. Everything else downloads, so an uploaded file can never run here. */
const PICTURES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };

export const pictureType = (name: string): string | undefined => PICTURES[name.split(".").pop()?.toLowerCase() ?? ""];
export const isPicture = (name: string) => Boolean(pictureType(name));
