/** Builds the Android app with the tools that come with Android Studio. Nothing is downloaded. */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

const stop = (message: string): never => { console.error(message); process.exit(1); };

const { values } = parseArgs({ options: { url: { type: "string" } } });
if (!values.url || !URL.canParse(values.url)) stop("Say where the app is hosted:\n  npm run apk -- --url https://teams.example.com");
const address = new URL(values.url!);
const test = address.protocol === "http:" && address.hostname === "localhost";
if (address.protocol !== "https:" && !test) stop("The address must start with https://, so passwords can't be read on the way. Only http://localhost is allowed, for testing.");

const android = path.resolve("android");
const main = path.join(android, "app", "src", "main");
const build = path.join(android, "build");
const signing = path.join(android, "signing");
const output = path.join(android, test ? "7DOT-Teams-test.apk" : "7DOT-Teams.apk");

const sdk = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Android", "Sdk")].find((p) => p && existsSync(p))
  ?? stop("The Android tools weren't found. Install Android Studio, or set ANDROID_HOME.");
const newest = (folder: string, name: RegExp, file: string) =>
  readdirSync(path.join(sdk, folder)).filter((n) => name.test(n) && existsSync(path.join(sdk, folder, n, file)))
    .sort((a, b) => b.localeCompare(a, "en", { numeric: true }))[0] ?? stop(`Nothing usable in ${path.join(sdk, folder)}. Install it in Android Studio's SDK Manager.`);
const exe = process.platform === "win32" ? ".exe" : "";
const tools = path.join(sdk, "build-tools", newest("build-tools", /^\d+(\.\d+)+$/, `aapt2${exe}`));
const platform = newest("platforms", /^android-\d+$/, "android.jar");
const androidJar = path.join(sdk, "platforms", platform, "android.jar");
const java = (tool: string) => (process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, "bin", tool + exe) : tool);
const run = (program: string, ...args: string[]) => execFileSync(program, args, { stdio: ["ignore", "inherit", "inherit"] });
const filesIn = (folder: string, ending: string) => readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(ending)).map((f) => path.join(folder, f));
const at = (...parts: string[]) => path.join(build, ...parts);

const { version } = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
const [major, minor, patch] = version.split(".").map(Number) as [number, number, number];
const MIN_ANDROID = "29"; // Android 10

rmSync(build, { recursive: true, force: true });
for (const folder of ["address/values", "java", "classes", "dex"]) mkdirSync(at(folder), { recursive: true });
writeFileSync(at("address", "values", "address.xml"), `<resources><string name="address" translatable="false">${address.origin}</string></resources>`);
writeFileSync(at("AndroidManifest.xml"), readFileSync(path.join(main, "AndroidManifest.xml"), "utf8").replace('"${allowHttp}"', `"${test}"`));

run(path.join(tools, `aapt2${exe}`), "compile", "--dir", path.join(main, "res"), "-o", at("res.zip"));
run(path.join(tools, `aapt2${exe}`), "compile", "--dir", at("address"), "-o", at("address.zip"));
run(path.join(tools, `aapt2${exe}`), "link", "-o", at("app.apk"), "-I", androidJar, "--manifest", at("AndroidManifest.xml"), "--java", at("java"),
  "--min-sdk-version", MIN_ANDROID, "--target-sdk-version", platform.slice("android-".length),
  "--version-code", String(major * 10_000 + minor * 100 + patch), "--version-name", version, at("res.zip"), at("address.zip"));
run(java("javac"), "-nowarn", "-Xlint:-options", "-encoding", "UTF-8", "-source", "11", "-target", "11", "-classpath", androidJar, "-d", at("classes"),
  ...filesIn(path.join(main, "java"), ".java"), ...filesIn(at("java"), ".java"));
run(java("java"), "-cp", path.join(tools, "lib", "d8.jar"), "com.android.tools.r8.D8", "--release", "--lib", androidJar, "--min-api", MIN_ANDROID, "--output", at("dex"), ...filesIn(at("classes"), ".class"));
run(java("jar"), "ufM", at("app.apk"), "-C", at("dex"), "classes.dex");
run(path.join(tools, `zipalign${exe}`), "-f", "-p", "4", at("app.apk"), at("aligned.apk"));

// Phones only accept an update signed with the same key as the version they have, so this key is made once and kept.
const key = path.join(signing, "7dot-teams.p12");
const password = path.join(signing, "password.txt");
if (!existsSync(key)) {
  mkdirSync(signing, { recursive: true });
  writeFileSync(password, randomBytes(24).toString("base64url"));
  run(java("keytool"), "-genkeypair", "-keystore", key, "-storetype", "PKCS12", "-storepass:file", password, "-alias", "app", "-keyalg", "RSA", "-keysize", "3072", "-validity", "10950", "-dname", "CN=7DOT Teams");
  console.log(`\nMade a new signing key in ${signing}. Keep a private copy: without it, phones can't update the app.`);
}
const signer = ["-jar", path.join(tools, "lib", "apksigner.jar")];
run(java("java"), ...signer, "sign", "--ks", key, "--ks-pass", `file:${password}`, "--ks-key-alias", "app", "--v4-signing-enabled", "false", "--out", output, at("aligned.apk"));
run(java("java"), ...signer, "verify", "--min-sdk-version", MIN_ANDROID, output);
rmSync(build, { recursive: true, force: true });
console.log(`\n${output}\nVersion ${version}, opens ${address.origin}`);
