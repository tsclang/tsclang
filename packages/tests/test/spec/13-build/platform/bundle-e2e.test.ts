// #278 toolchain bundles — opt-in e2e. Downloads the REAL bundles from the
// tsclang GitHub release into a throwaway TSC_HOME and builds through the
// isolated toolchains (not PATH). Gated: network + ~1.5 GB of downloads are
// not part of a normal test run.
//
//   TSC_E2E_BUNDLES=desktop   pnpm test:engine packages/tests/test/spec/13-build/platform
//   TSC_E2E_BUNDLES=avr
//   TSC_E2E_BUNDLES=wasm
//   TSC_E2E_BUNDLES=android   (full host matrix since 0.1.1; 0.2.0 also
//                               downloads libuv and links -luv through it)
//   TSC_E2E_BUNDLES=all
//
// The catalog fixture is the committed catalog.json with the .tspkg url
// pointed at the local archive (like reference-platform's crash test); the
// toolchain urls stay REAL — the download path is what this suite tests.

import { spawn } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { after, describe, expect, test } from "@tsclang/test-engine"
import { bashLoginArgs, msys2Bash, shQuote, toMsysPath } from "@tsclang/test-engine"

const here = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(here, "..", "..", "..", "..", "..", "..")
const DIST_BIN = join(ROOT, "packages", "cli", "dist", "index.js")
const REGISTRY_DIR = join(ROOT, "packages", "registry")

const MODE = process.env.TSC_E2E_BUNDLES ?? ""
const SELECTED = MODE === "all"
  ? ["desktop", "avr", "wasm", "android"]
  : MODE.split(",").map((s) => s.trim()).filter(Boolean)

// A case whose toolchain bundle is not published for this host os-arch can
// mark itself osArch-gated (unused today: every current bundle covers its
// selectable hosts — android went full-matrix in 0.1.1).
const HOST_OS_ARCH = process.platform === "win32"
  ? "win32-x64"
  : process.platform === "darwin"
    ? (process.arch === "x64" ? "darwin-x64" : "darwin-arm64")
    : "linux-x64"

const tmpDirs: string[] = []
function mkTmp(): string {
  const d = mkdtempSync(join(tmpdir(), "tsc-bundle-"))
  tmpDirs.push(d)
  return d
}
after(() => { for (const d of tmpDirs) rmSync(d, { recursive: true, force: true }) })

function runCli(args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv }): Promise<{ code: number; stdout: string; stderr: string }> {
  // Same win32 MSYS2-login wrapper as reference-platform.test.ts — the CLI
  // itself then spawns the ISOLATED toolchains directly (no MSYS2 needed
  // for them: llvm-mingw/Zak's are standalone mingw distros).
  const bash = process.platform === "win32" ? msys2Bash() : null
  const argv: string[] = []
  let cmd: string
  if (bash) {
    const script = `cd ${shQuote(toMsysPath(opts.cwd))} && ${shQuote(toMsysPath(process.execPath))} ${shQuote(toMsysPath(DIST_BIN))} ${args.map(shQuote).join(" ")}`
    cmd = bash
    argv.push(...bashLoginArgs(script))
  } else {
    cmd = process.execPath
    argv.push(DIST_BIN, ...args)
  }
  return new Promise((resolveFn, reject) => {
    const proc = spawn(cmd, argv, { cwd: opts.cwd, env: opts.env, stdio: ["ignore", "pipe", "pipe"] })
    let stdout = ""
    let stderr = ""
    // Bundles are big (clang ~190 MB, emcc ~750 MB): download+extract can
    // take minutes on slow links.
    const timer = setTimeout(() => { proc.kill("SIGKILL"); reject(new Error("runCli timeout")) }, 20 * 60_000)
    proc.stdout.on("data", (d: Buffer) => { stdout += d.toString() })
    proc.stderr.on("data", (d: Buffer) => { stderr += d.toString() })
    proc.on("error", (e) => { clearTimeout(timer); reject(e) })
    proc.on("close", (code) => { clearTimeout(timer); resolveFn({ code: code ?? -1, stdout, stderr }) })
  })
}

interface Case {
  platform: string
  version: string
  toolchains: Array<[name: string, version: string, dir: string]>
  source: string
  buildArgs: string[]
  verify: (dir: string) => void
  /** host os-arch the toolchain downloads cover; undefined = all hosts */
  osArch?: string
}

const CASES: Case[] = [
  {
    platform: "desktop",
    version: "0.4.0", // #282: clang/LLVM-only bundles, release toolchains-v2
    toolchains: [["clang", "23.1.5", "desktop@0.4.0/clang@23.1.5"]],
    source: 'function main(): void {\n    console.log("hello isolated clang");\n}\n\nmain();\n',
    buildArgs: ["build", "--build", "desktop"],
    verify: () => { /* emit exec: the program's stdout is checked directly */ },
  },
  {
    platform: "avr",
    version: "0.3.0",
    toolchains: [["avr-gcc", "16.1.0", "avr@0.3.0/avr-gcc@16.1.0"], ["avrdude", "8.3", "avr@0.3.0/avrdude@8.3"]],
    source: "function main(): void {\n    let x: u8 = 1;\n    x = (x + 2) as u8;\n}\n\nmain();\n",
    buildArgs: ["build", "--build", "avr"],
    verify: (dir) => {
      expect(existsSync(join(dir, "build", "avr", "main.hex"))).toBe(true)
    },
  },
  {
    platform: "wasm",
    version: "0.3.0",
    toolchains: [["emcc", "7.0.0", "wasm@0.3.0/emcc@7.0.0"]],
    source: 'function main(): void {\n    console.log("hello wasm");\n}\n\nmain();\n',
    buildArgs: ["build", "--build", "wasm"],
    verify: (dir) => {
      expect(existsSync(join(dir, "build", "wasm", "main.wasm"))).toBe(true)
    },
  },
  {
    // #283: the NDK repack — the isolated bundle must carry its own sysroot
    // (--sysroot after the repack) and produce a PIE aarch64 ELF, not a host
    // binary. The artifact cannot run on the build host: the run story is
    // adb (see android-nightly.yml), here we verify the object identity.
    // #287: 0.2.0 installs a SECOND bundle — libuv (from-source mobile
    // slices) — and the android-async preset links through it (-luv from
    // the isolated libuv@1.53.0, no PATH involvement).
    platform: "android",
    version: "0.2.0",
    toolchains: [
      ["ndk-clang", "30.0.16248370", "android@0.2.0/ndk-clang@30.0.16248370"],
      ["libuv", "1.53.0", "android@0.2.0/libuv@1.53.0"],
    ],
    source: "function main(): void {\n    let x: i32 = 40;\n    x = x + 2;\n}\n\nmain();\n",
    buildArgs: ["build", "--build", "android"],
    verify: (dir) => {
      const bin = join(dir, "build", "android", "main")
      expect(existsSync(bin)).toBe(true)
      const elf = readFileSync(bin)
      expect([elf[0], elf[1], elf[2], elf[3]].join(",")).toBe("127,69,76,70") // \x7fELF magic
      expect(elf[16]).toBe(3) // e_type = ET_DYN (PIE executable)
      expect([elf[18], elf[19]].join(",")).toBe("183,0") // e_machine = EM_AARCH64 (0xB7)
    },
  },
]

describe("13-build/platform бандлы тулчейнов — opt-in e2e (TSC_E2E_BUNDLES, #278)", () => {
  if (!MODE) return

  for (const c of CASES.filter((x) => SELECTED.includes(x.platform) && (x.osArch ?? HOST_OS_ARCH) === HOST_OS_ARCH)) {
    test(`${c.platform}: install качает бандлы в изолированный TSC_HOME; build идёт через них`, async () => {
      const dir = mkTmp()
      const home = mkTmp()
      writeFileSync(join(dir, "tsc.package.json"), JSON.stringify({
        name: "@demo/e2e", version: "0.1.0", main: "main.tsc",
      }, null, 2), "utf8")
      writeFileSync(join(dir, "main.tsc"), c.source, "utf8")
      // Catalog fixture: committed catalog, .tspkg urls → local files,
      // toolchain urls stay real (GitHub release). The versions map (#280)
      // must follow the flat location — the parser rejects flat/versions
      // url desync entries.
      const catalog = JSON.parse(readFileSync(join(REGISTRY_DIR, "catalog.json"), "utf8"))
      // Archive files are committed as "@tsclang-desktop-0.2.0.tspkg" — the
      // leading @ survives the scope→dash rewrite of the inner "/" only.
      for (const pkg of catalog.packages) {
        const file = `${pkg.name.replace("/", "-")}-${pkg.version}.tspkg`
        const local = join(REGISTRY_DIR, "archives", file)
        if (existsSync(local)) {
          const fileUrl = `file://${local.replace(/\\/g, "/")}`
          const flatUrl = pkg.location.url
          pkg.location.url = fileUrl
          for (const v of Object.values(pkg.versions ?? {})) {
            if (v.location.url === flatUrl) v.location.url = fileUrl
          }
        }
      }
      const fixture = join(dir, "catalog.json")
      writeFileSync(fixture, JSON.stringify(catalog), "utf8")
      const env = {
        ...process.env,
        TSC_HOME: home,
        TSC_REGISTRY: fixture,
        TSC_TOOLCHAINS: "always",
        TSC_CATALOG_CACHE: join(home, "catalog-cache.json"),
      }

      const install = await runCli(["platform", "install", `@tsclang/${c.platform}`], { cwd: dir, env })
      expect(install.code).toBe(0)
      expect(install.stdout).toContain(`Installed @tsclang/${c.platform}@${c.version}`)
      for (const [name, version, rel] of c.toolchains) {
        const tcDir = join(home, ".tsclang", "platforms", ...rel.split("/"))
        expect(existsSync(tcDir)).toBe(true)
        if (name === "libuv") {
          // libuv is the first bundle with no binaries at all: flat include/
          // + lib/<triple>/ layout — the root IS the binDir (the
          // findIsolatedToolchain contract for bin-less bundles). The static
          // archive must be a real `ar` member-carrying object.
          expect(existsSync(join(tcDir, "include", "uv.h"))).toBe(true)
          const a = readFileSync(join(tcDir, "lib", "aarch64-linux-android28", "libuv.a"))
          expect(a.subarray(0, 8).toString()).toBe("!<arch>\n")
          continue
        }
        // The layout contract findIsolatedToolchain relies on: bin/ at the
        // root (or a flat root) with the tool inside.
        const bin = existsSync(join(tcDir, "bin")) ? join(tcDir, "bin") : tcDir
        expect(existsSync(join(bin, process.platform === "win32" ? `${name}.exe` : name))).toBe(true)
      }

      const build = await runCli(c.buildArgs, { cwd: dir, env })
      expect(build.code).toBe(0)
      c.verify(dir)
      if (c.platform === "desktop") expect(build.stdout).toContain("hello isolated clang")

      // #287: the android-async preset — async source + libuv scheduler.
      // The CLI must resolve -luv from the ISOLATED libuv bundle (define
      // scan → findIsolatedToolchain('libuv') → lib/<triple>) and produce
      // the same aarch64 PIE identity as the non-async build.
      if (c.platform === "android") {
        writeFileSync(join(dir, "main.tsc"), 'async function work(): number {\n    return 40;\n}\n\nasync function main(): void {\n    const n: number = await work();\n    console.log(n + 2);\n}\n\nmain();\n', "utf8")
        const asyncBuild = await runCli(["build", "--build", "android-async"], { cwd: dir, env })
        expect(asyncBuild.code).toBe(0)
        const bin = join(dir, "build", "android-async", "main")
        expect(existsSync(bin)).toBe(true)
        const elf = readFileSync(bin)
        expect([elf[0], elf[1], elf[2], elf[3]].join(",")).toBe("127,69,76,70")
        expect(elf[16]).toBe(3) // ET_DYN (PIE)
        expect([elf[18], elf[19]].join(",")).toBe("183,0") // EM_AARCH64
      }
    })
  }
})
