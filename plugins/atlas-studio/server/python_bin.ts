import { spawnSync } from "node:child_process";

export interface PythonCmd {
  bin: string;
  prefixArgs: string[];
}

let cachedPython: PythonCmd | null = null;

function isPython3Working(bin: string, prefixArgs: string[]): boolean {
  try {
    const res = spawnSync(
      bin,
      [...prefixArgs, "-c", "import sys; assert sys.version_info[0] == 3"],
      { stdio: "ignore", timeout: 4000, windowsHide: true }
    );
    return res.status === 0;
  } catch {
    return false;
  }
}

/**
 * Cross-platform Python 3 resolver (macOS / Linux / Windows).
 * On Windows, avoids the Microsoft Store `python3` alias trap by preferring
 * `python` and `py -3` and validating that Python 3 actually executes.
 */
export function resolvePythonBin(): PythonCmd {
  if (cachedPython) return cachedPython;

  const envOverride = process.env.ATLAS_PYTHON?.trim();
  const candidates: PythonCmd[] = [];
  if (envOverride) {
    candidates.push({ bin: envOverride, prefixArgs: [] });
  }
  if (process.platform === "win32") {
    candidates.push(
      { bin: "python", prefixArgs: [] },
      { bin: "py", prefixArgs: ["-3"] },
      { bin: "python3", prefixArgs: [] }
    );
  } else {
    candidates.push(
      { bin: "python3", prefixArgs: [] },
      { bin: "python", prefixArgs: [] }
    );
  }

  for (const cand of candidates) {
    if (isPython3Working(cand.bin, cand.prefixArgs)) {
      cachedPython = cand;
      return cand;
    }
  }

  // Fallback so caller surfaces a clear runtime error
  return process.platform === "win32"
    ? { bin: "python", prefixArgs: [] }
    : { bin: "python3", prefixArgs: [] };
}

export function buildPythonArgs(scriptArgs: string[]): { bin: string; args: string[] } {
  const py = resolvePythonBin();
  return { bin: py.bin, args: [...py.prefixArgs, ...scriptArgs] };
}
