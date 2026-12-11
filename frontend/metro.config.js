// metro.config.js
//
// Windows: when many files change at once (a big save, a git checkout or commit,
// a web build into dist/) Metro opens files faster than Windows allows and the
// dev server dies with "EMFILE: too many open files". graceful-fs queues opens
// and retries them instead of failing; patched first, before anything else loads.
require("graceful-fs").gracefulify(require("fs"));

const path = require("path");
const { getDefaultConfig } = require("expo/metro-config");
const { withNativeWind } = require("nativewind/metro");

const config = getDefaultConfig(__dirname);

// Folders inside the project that are NOT app source. Metro crawls, watches and
// caches everything under the project root; `.kilo/worktrees` holds a full second
// copy of the repo, which doubled the work and caused "EMFILE: too many open files"
// on Windows. Matched by absolute path so nothing else can be caught by accident.
const IGNORED_DIRS = [
  ".kilo",
  "dist",
  "desktop",
  ".claude",
  ".git",
  ".vscode",
  path.join("android", ".gradle"),
  path.join("android", "build"),
  path.join("android", "app", "build"),
];

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const ignoredPatterns = IGNORED_DIRS.map(
  (dir) => new RegExp(`^${escapeRegExp(path.join(__dirname, dir))}([\\\\/].*)?$`)
);

// Keep Expo's own defaults (.expo/types, android/app/build, ios/Pods, …).
const existing = config.resolver.blockList;
config.resolver.blockList = [
  ...(Array.isArray(existing) ? existing : existing ? [existing] : []),
  ...ignoredPatterns,
];

// ---------- Desktop console variants (frontend/desktop) ----------
// A module may have a desktop-only twin next to it: Foo.tsx + Foo.desktop.tsx. The desktop
// export (desktop/scripts/export-web.js sets WAZIPOS_DESKTOP=1) uses the twin wherever Foo is
// imported; every other build (website, Android, iOS) never sees it: *.desktop.* files and
// the components/console folder are blocked there, so they are not even bundled.
// Never put a *.desktop.* file under app/: Expo Router would see it as a route.
const DESKTOP = process.env.WAZIPOS_DESKTOP === "1";
const CONSOLE_DIR = path.join(__dirname, "components", "console");
const SOURCE_EXT = /\.(tsx|ts|jsx|js)$/;

if (!DESKTOP) {
  config.resolver.blockList = [
    ...config.resolver.blockList,
    new RegExp(`^${escapeRegExp(CONSOLE_DIR)}([\\\\/].*)?$`),
    new RegExp(`^${escapeRegExp(__dirname)}[\\\\/](?!node_modules[\\\\/]).*\\.desktop\\.(tsx|ts|jsx|js)$`),
  ];
}

const finalConfig = withNativeWind(config, { input: "./global.css" });

if (DESKTOP) {
  const fs = require("fs");
  const upstream = finalConfig.resolver.resolveRequest;
  const root = __dirname.toLowerCase();
  const twins = new Map(); // source file -> its desktop twin, or null
  const twinOf = (file) => {
    if (twins.has(file)) return twins.get(file);
    const match = file.match(SOURCE_EXT);
    let twin = null;
    if (match) {
      // Foo.tsx / Foo.web.tsx -> Foo.desktop.tsx (or .ts)
      const base = file.slice(0, -match[0].length).replace(/\.(web|native|android|ios)$/, "");
      twin = [".desktop.tsx", ".desktop.ts"].map((ext) => base + ext).find((p) => fs.existsSync(p)) || null;
    }
    twins.set(file, twin);
    return twin;
  };
  finalConfig.resolver.resolveRequest = (context, moduleName, platform) => {
    const result = upstream ? upstream(context, moduleName, platform) : context.resolveRequest(context, moduleName, platform);
    const file = result && result.type === "sourceFile" ? result.filePath : null;
    if (!file) return result;
    const lower = file.toLowerCase();
    if (!lower.startsWith(root) || /[\\/]node_modules[\\/]/.test(lower) || /\.desktop\.[jt]sx?$/.test(lower)) return result;
    const twin = twinOf(file);
    // A twin may import the module it replaces (to reuse parts of it): no redirect then.
    if (!twin || context.originModulePath === twin) return result;
    return { type: "sourceFile", filePath: twin };
  };
}

module.exports = finalConfig;
