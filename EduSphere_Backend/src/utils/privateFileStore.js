const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");

const MIME_TYPES = new Map([
  ["application/pdf", "pdf"],
  ["image/jpeg", "jpg"],
  ["image/png", "png"]
]);

function detectMimeType(buffer) {
  if (buffer.subarray(0, 5).toString("ascii") === "%PDF-") return "application/pdf";
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  return null;
}

function createPrivateFileStore(directory) {
  async function save(buffer, mimeType) {
    const extension = MIME_TYPES.get(mimeType);
    if (!extension) throw new Error("Unsupported private file MIME type.");
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    const key = `${crypto.randomUUID()}.${extension}`;
    const target = path.join(directory, key);
    await fs.writeFile(target, buffer, { flag: "wx", mode: 0o600 });
    return key;
  }

  async function remove(key) {
    if (!/^[0-9a-f-]{36}\.(pdf|jpg|png)$/.test(key)) {
      throw new Error("Invalid private file key.");
    }
    await fs.rm(path.join(directory, key), { force: true });
  }

  async function read(key) {
    if (!/^[0-9a-f-]{36}\.(pdf|jpg|png)$/.test(key)) {
      throw new Error("Invalid private file key.");
    }
    return fs.readFile(path.join(directory, key));
  }

  return { save, remove, read };
}

module.exports = { createPrivateFileStore, detectMimeType };
