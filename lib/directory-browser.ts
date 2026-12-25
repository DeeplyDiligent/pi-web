import { mkdir, readdir, realpath, stat } from "fs/promises";
import path from "path";
import { runtimeHome } from "./runtime-home";
import { compareFileNames } from "./search-tree";

export interface BrowsableDirectory {
  name: string;
  path: string;
}

export function shouldShowWindowsDrivePicker(
  directory?: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  return platform === "win32" && !directory;
}

export function getBrowseStartDirectory(directory?: string): string {
  return directory || runtimeHome();
}

export function getWindowsDriveCandidates(): BrowsableDirectory[] {
  return "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").map((letter) => ({
    name: `${letter}:`,
    path: `${letter}:\\`,
  }));
}

export async function listWindowsDrives(): Promise<BrowsableDirectory[]> {
  const candidates = await Promise.all(getWindowsDriveCandidates().map(async (drive) => {
    try {
      const driveStat = await stat(drive.path);
      return driveStat.isDirectory() ? drive : null;
    } catch {
      return null;
    }
  }));

  return candidates.filter((drive): drive is BrowsableDirectory => drive !== null);
}

/** `~/x`, and on Windows also `~\x`, names x in the home folder. */
export function isHomeRelative(directory: string, platform: NodeJS.Platform = process.platform): boolean {
  return directory.startsWith("~/") || (platform === "win32" && directory.startsWith("~\\"));
}

export function normalizeDirectory(directory: string): string {
  if (directory === "~") return runtimeHome();
  if (isHomeRelative(directory)) return path.resolve(runtimeHome(), directory.slice(2));
  return path.resolve(directory);
}

export function getParentDirectory(directory: string): string | null {
  const pathApi = /^[a-zA-Z]:[\\/]/.test(directory) || directory.startsWith("\\\\")
    ? path.win32
    : path.posix;
  const normalized = pathApi.normalize(directory);
  const parent = pathApi.dirname(normalized);
  return parent === normalized ? null : parent;
}

export async function resolveDirectory(directory: string): Promise<string> {
  return realpath(normalizeDirectory(directory));
}

export class InvalidDirectoryNameError extends Error {
  constructor() {
    super("Enter a folder name without slashes or control characters");
    this.name = "InvalidDirectoryNameError";
  }
}

export function isValidDirectoryName(name: string): boolean {
  return Boolean(name) && name !== "." && name !== ".." && !/[\\/\u0000-\u001f]/.test(name);
}

/** Create one direct child of an existing directory and return its canonical path. */
export async function createChildDirectory(parentDirectory: string, name: string): Promise<string> {
  const folderName = name.trim();
  if (!isValidDirectoryName(folderName)) {
    throw new InvalidDirectoryNameError();
  }

  const resolvedParent = await resolveDirectory(parentDirectory);
  const parentStat = await stat(resolvedParent);
  if (!parentStat.isDirectory()) {
    throw Object.assign(new Error("Parent path is not a directory"), { code: "ENOTDIR" });
  }

  const createdPath = path.join(resolvedParent, folderName);
  await mkdir(createdPath);
  return realpath(createdPath);
}

export const createDirectory = createChildDirectory;

export async function listDirectories(directory: string): Promise<BrowsableDirectory[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  // 忽略损坏、不可访问或不指向目录的符号链接。
  const candidates = await Promise.all(entries.map(async (entry) => {
    if (entry.isDirectory()) {
      return { name: entry.name, path: path.join(directory, entry.name) };
    }
    if (!entry.isSymbolicLink()) return null;

    try {
      const entryPath = path.join(directory, entry.name);
      const realEntryPath = await realpath(entryPath);
      const entryStat = await stat(realEntryPath);
      if (!entryStat.isDirectory()) return null;
      return { name: entry.name, path: entryPath };
    } catch {
      return null;
    }
  }));

  // Hidden folders last: a home folder has dozens, and the projects stood below them all.
  const isHidden = (entry: BrowsableDirectory) => Number(entry.name.startsWith("."));
  return candidates
    .filter((entry): entry is BrowsableDirectory => entry !== null)
    .sort((left, right) => isHidden(left) - isHidden(right) || compareFileNames(left.name, right.name));
}
