/** "Chrome on Windows", from what the browser says about itself. Only a help for recognising a device, never proof. */
export function deviceName(agent: string | null | undefined): string {
  const found = (list: [RegExp, string][]) => list.find(([mark]) => mark.test(agent ?? ""))?.[1];
  // The order matters: Edge also says Chrome, and Chrome also says Safari.
  const browser = found([[/Edg(e|A|iOS)?\//, "Edge"], [/OPR\//, "Opera"], [/SamsungBrowser\//, "Samsung Internet"], [/(Firefox|FxiOS)\//, "Firefox"], [/(Chrome|CriOS)\//, "Chrome"], [/Safari\//, "Safari"]]);
  const system = found([[/iPhone/, "iPhone"], [/iPad/, "iPad"], [/Android/, "Android"], [/Windows/, "Windows"], [/Mac OS X/, "Mac"], [/CrOS/, "Chromebook"], [/Linux/, "Linux"]]);
  return browser && system ? `${browser} on ${system}` : browser ?? system ?? "Unknown device";
}
