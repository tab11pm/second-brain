import { constants } from "node:fs";
import { lstat, open, readdir } from "node:fs/promises";
import { join } from "node:path";
import { SbError, type FsEntry, type ReadonlyFs } from "@second-brain/plugin-sdk";

const CHUNK_BYTES = 64 * 1024;
const INDEX_STEP = 64 * 1024;
const MAX_INDEX_POINTS = 4096;

interface Point { chars: number; bytes: number }
interface FileIndex { mtime: number; size: number; points: Point[] }

function fsError(error: unknown): SbError {
  const code = (error as NodeJS.ErrnoException)?.code;
  return new SbError({
    code: code === "EACCES" || code === "EPERM" ? "fs_access_denied" : "fs_read_failed",
    message: code === "EACCES" || code === "EPERM" ? "Нет доступа к файлу" : "Не удалось прочитать файл",
    retryable: false,
  });
}

function completeUtf8Length(bytes: Buffer): number {
  let start = bytes.length - 1;
  while (start >= 0 && (bytes[start]! & 0xc0) === 0x80) start -= 1;
  if (start < 0) return 0;
  const lead = bytes[start]!;
  const expected = lead < 0x80 ? 1 : lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc2 ? 2 : 1;
  return bytes.length - start < expected ? start : bytes.length;
}

function safePrefix(text: string, units: number): number {
  if (units > 0 && units < text.length) {
    const previous = text.charCodeAt(units - 1);
    const next = text.charCodeAt(units);
    if (previous >= 0xd800 && previous <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) return units - 1;
  }
  return units;
}

function entry(path: string, stat: Awaited<ReturnType<typeof lstat>>): FsEntry | null {
  if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory())) return null;
  return {
    path,
    kind: stat.isDirectory() ? "dir" : "file",
    size: stat.isFile() ? Number(stat.size) : 0,
    mtime: stat.mtime.toISOString(),
  };
}

export function createRuntimeFs(): ReadonlyFs {
  const indexes = new Map<string, FileIndex>();

  async function getEntry(path: string): Promise<FsEntry | null> {
    try { return entry(path, await lstat(path)); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT" || (error as NodeJS.ErrnoException).code === "ENOTDIR") return null;
      throw fsError(error);
    }
  }

  async function locate(handle: Awaited<ReturnType<typeof open>>, path: string, file: FsEntry, target: number): Promise<Point> {
    const stat = await lstat(path);
    let index = indexes.get(path);
    if (!index || index.size !== stat.size || index.mtime !== stat.mtimeMs) {
      index = { size: stat.size, mtime: stat.mtimeMs, points: [{ chars: 0, bytes: 0 }] };
      indexes.set(path, index);
    }
    const point = [...index.points].reverse().find((candidate) => candidate.chars <= target) ?? index.points[0]!;
    let chars = point.chars;
    let bytes = point.bytes;
    let pending = Buffer.alloc(0);
    let nextIndex = Math.floor(chars / INDEX_STEP + 1) * INDEX_STEP;
    while (chars < target && bytes < file.size) {
      const buffer = Buffer.allocUnsafe(CHUNK_BYTES);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, bytes);
      if (bytesRead === 0) break;
      const chunk = buffer.subarray(0, bytesRead);
      const combined = pending.length ? Buffer.concat([pending, chunk]) : chunk;
      const complete = completeUtf8Length(combined);
      const text = combined.subarray(0, complete).toString("utf8");
      const baseByte = bytes - pending.length;
      const baseChars = chars;
      while (nextIndex <= baseChars + text.length) {
        const units = safePrefix(text, nextIndex - baseChars);
        if (units > 0) addPoint(index, { chars: baseChars + units, bytes: baseByte + Buffer.byteLength(text.slice(0, units)) });
        nextIndex += INDEX_STEP;
      }
      chars += text.length;
      bytes += bytesRead;
      pending = combined.subarray(complete);
      if (chars >= target) {
        const units = safePrefix(text, target - baseChars);
        const result = { chars: baseChars + units, bytes: baseByte + Buffer.byteLength(text.slice(0, units)) };
        if (result.chars === target) addPoint(index, result);
        return result;
      }
    }
    if (pending.length && bytes >= file.size) {
      const text = pending.toString("utf8");
      chars += text.length;
      if (chars >= target) return { chars: target, bytes };
    }
    return { chars, bytes };
  }

  function addPoint(index: FileIndex, point: Point): void {
    const last = index.points.at(-1);
    if (last?.chars === point.chars) {
      if (last.bytes !== point.bytes) index.points[index.points.length - 1] = point;
      return;
    }
    if (index.points.some((cached) => cached.chars === point.chars)) return;
    index.points.push(point);
    if (index.points.length > MAX_INDEX_POINTS) {
      index.points = index.points.filter((_, position) => position === 0 || position % 2 === 0);
    }
  }

  return {
    async list(dir) {
      try {
        const directory = await lstat(dir);
        if (directory.isSymbolicLink() || !directory.isDirectory()) return [];
        const children = await readdir(dir);
        const entries = await Promise.all(children.map(async (name) => getEntry(join(dir, name))));
        return entries.filter((item): item is FsEntry => item !== null);
      } catch (error) {
        if (error instanceof SbError) throw error;
        throw fsError(error);
      }
    },
    stat: getEntry,
    async readText(path, range = {}) {
      const file = await getEntry(path);
      if (!file || file.kind !== "file") throw new SbError({ code: "fs_not_found", message: "Файл не найден", retryable: false });
      const start = Math.max(0, Math.trunc(range.start ?? 0));
      const end = range.end === undefined ? Number.POSITIVE_INFINITY : Math.max(start, Math.trunc(range.end));
      let handle: Awaited<ReturnType<typeof open>> | undefined;
      try {
        handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
        const point = await locate(handle, path, file, start);
        const skip = start - point.chars;
        const length = end - start;
        let pos = point.bytes;
        let pending = Buffer.alloc(0);
        let text = "";
        const maxUnits = Number.isFinite(length) ? length + skip : Number.POSITIVE_INFINITY;
        while (text.length < maxUnits && pos < file.size) {
          const buffer = Buffer.allocUnsafe(CHUNK_BYTES);
          const { bytesRead } = await handle.read(buffer, 0, buffer.length, pos);
          if (bytesRead === 0) break;
          const combined = pending.length ? Buffer.concat([pending, buffer.subarray(0, bytesRead)]) : buffer.subarray(0, bytesRead);
          const complete = completeUtf8Length(combined);
          text += combined.subarray(0, complete).toString("utf8");
          pending = combined.subarray(complete);
          pos += bytesRead;
        }
        if (pending.length && pos >= file.size) text += pending.toString("utf8");
        const result = text.slice(skip, Number.isFinite(length) ? skip + length : undefined);
        const safe = safePrefix(text, skip + result.length);
        if (safe === skip + result.length && result.length > 0) {
          const index = indexes.get(path);
          if (index) addPoint(index, { chars: point.chars + safe, bytes: point.bytes + Buffer.byteLength(text.slice(0, safe)) });
        }
        return result;
      } catch (error) { throw fsError(error); }
      finally { await handle?.close(); }
    },
  };
}
