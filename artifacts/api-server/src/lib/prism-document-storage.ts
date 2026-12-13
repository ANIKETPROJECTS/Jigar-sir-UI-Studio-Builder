import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { ApiError } from "./prism-database";

const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
const MAX_FILE_COUNT = 10;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface IncomingCommunicationAttachment {
  FileId: number;
  FileName: string;
  FileSize: number;
  FileType: "PDF" | "Image" | "Word" | "Excel" | "Other";
  DataUrl?: string;
}

export interface StoredCommunicationAttachment
  extends Omit<IncomingCommunicationAttachment, "DataUrl"> {
  StorageId: string;
  StorageKey: string;
}

function documentRoot(): string {
  const configuredRoot = process.env["PRISM_DOCUMENT_ROOT"]?.trim();
  if (!configuredRoot) {
    throw new ApiError(
      503,
      "Document storage is not configured. Set PRISM_DOCUMENT_ROOT for the API server.",
    );
  }

  const looksLikeWindowsPath =
    /^[a-zA-Z]:[\\/]/.test(configuredRoot) || configuredRoot.startsWith("\\\\");
  if (looksLikeWindowsPath && process.platform !== "win32") {
    throw new ApiError(
      503,
      "PRISM_DOCUMENT_ROOT is a Windows path, but the API is running on Linux. Run the API on that Windows server or mount the share into the API environment.",
    );
  }

  return resolve(configuredRoot);
}

function safeStoredName(fileName: string): string {
  const trimmed = fileName
    .normalize("NFKC")
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, "_")
    .replace(/[. ]+$/g, "")
    .trim()
    .slice(0, 180);
  return trimmed || "document";
}

function parseDataUrl(dataUrl: string): Buffer {
  const match =
    /^data:[a-zA-Z0-9!#$&^_.+-]+\/[a-zA-Z0-9!#$&^_.+-]+;base64,([A-Za-z0-9+/]*={0,2})$/.exec(
      dataUrl,
    );
  if (!match) {
    throw new ApiError(400, "An attached file has invalid file data.");
  }
  const encoded = match[1];
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.toString("base64") !== encoded) {
    throw new ApiError(400, "An attached file has invalid file data.");
  }
  return bytes;
}

function storedPath(storageKey: string): string {
  const segments = storageKey.split("/");
  const storedFileName = segments[3] ?? "";
  const storedId = storedFileName.slice(0, 36);
  if (
    segments.length !== 4 ||
    !/^Customer--?\d+$/.test(segments[0]) ||
    !/^Project-\d+$/.test(segments[1]) ||
    segments[2] !== "Communication Documents" ||
    !UUID_PATTERN.test(storedId) ||
    storedFileName[36] !== "-"
  ) {
    throw new ApiError(404, "The requested document could not be found.");
  }

  const root = documentRoot();
  const fullPath = resolve(root, ...segments);
  const pathFromRoot = relative(root, fullPath);
  if (
    !pathFromRoot ||
    pathFromRoot === ".." ||
    pathFromRoot.startsWith(`..${sep}`) ||
    isAbsolute(pathFromRoot)
  ) {
    throw new ApiError(404, "The requested document could not be found.");
  }
  return fullPath;
}

export async function storeCommunicationAttachments(
  customerId: number,
  projectId: number,
  attachments: IncomingCommunicationAttachment[],
): Promise<{ attachments: StoredCommunicationAttachment[]; createdPaths: string[] }> {
  if (!Number.isSafeInteger(customerId) || customerId === 0) {
    throw new ApiError(409, "The enquiry does not have a valid customer.");
  }
  if (!Number.isSafeInteger(projectId) || projectId <= 0) {
    throw new ApiError(409, "Link this enquiry to a project before attaching documents.");
  }
  if (!attachments.length || attachments.length > MAX_FILE_COUNT) {
    throw new ApiError(413, `Attach between 1 and ${MAX_FILE_COUNT} files at a time.`);
  }

  const root = documentRoot();
  let totalBytes = 0;
  const storedAttachments: StoredCommunicationAttachment[] = [];
  const createdPaths: string[] = [];

  try {
    for (const attachment of attachments) {
      if (typeof attachment.DataUrl !== "string") {
        throw new ApiError(400, "Each new attachment must include its file data.");
      }
      const bytes = parseDataUrl(attachment.DataUrl);
      if (
        bytes.length === 0 ||
        bytes.length > MAX_FILE_BYTES ||
        attachment.FileSize !== bytes.length
      ) {
        throw new ApiError(
          413,
          "Each file must be under 8 MiB and match its uploaded file size.",
        );
      }
      totalBytes += bytes.length;
      if (totalBytes > MAX_TOTAL_BYTES) {
        throw new ApiError(413, "The total size of attached files must be under 20 MiB.");
      }

      const storageId = randomUUID();
      const storageKey = [
        `Customer-${customerId}`,
        `Project-${projectId}`,
        "Communication Documents",
        `${storageId}-${safeStoredName(attachment.FileName)}`,
      ].join("/");
      const fullPath = storedPath(storageKey);
      await mkdir(dirname(fullPath), { recursive: true });
      await writeFile(fullPath, bytes, { flag: "wx", mode: 0o600 });
      createdPaths.push(fullPath);
      storedAttachments.push({
        FileId: attachment.FileId,
        FileName: attachment.FileName,
        FileSize: bytes.length,
        FileType: attachment.FileType,
        StorageId: storageId,
        StorageKey: storageKey,
      });
    }
    return { attachments: storedAttachments, createdPaths };
  } catch (error) {
    await Promise.all(createdPaths.map((filePath) => rm(filePath, { force: true })));
    if (error instanceof ApiError) throw error;
    throw new ApiError(
      503,
      "The configured document folder is unavailable or not writable. Check PRISM_DOCUMENT_ROOT.",
    );
  }
}

export async function removeStagedCommunicationAttachments(
  createdPaths: string[],
): Promise<void> {
  await Promise.all(createdPaths.map((filePath) => rm(filePath, { force: true })));
}

export async function readCommunicationAttachment(storageKey: string): Promise<Buffer> {
  const fullPath = storedPath(storageKey);
  try {
    return await readFile(fullPath);
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      throw new ApiError(404, "The requested document could not be found on the server.");
    }
    throw new ApiError(
      503,
      "The configured document folder is unavailable. Check PRISM_DOCUMENT_ROOT.",
    );
  }
}

export function communicationDocumentContentType(fileName: string): string {
  const extension = fileName.split(".").pop()?.toLowerCase();
  switch (extension) {
    case "png":
      return "image/png";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "gif":
      return "image/gif";
    case "webp":
      return "image/webp";
    default:
      return "application/octet-stream";
  }
}

export const communicationDocumentLimits = {
  maxFileBytes: MAX_FILE_BYTES,
  maxTotalBytes: MAX_TOTAL_BYTES,
  maxFileCount: MAX_FILE_COUNT,
};
