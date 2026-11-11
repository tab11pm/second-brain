import type { FileDto } from "@second-brain/plugin-sdk";

// The core returns the file content; the browser saves it through a temporary link.
export function downloadFile(f: FileDto): void {
  const url = URL.createObjectURL(new Blob([f.content], { type: f.mime }));
  const link = document.createElement("a");
  link.href = url;
  link.download = f.filename;
  document.body.append(link);
  link.click();
  link.remove();
  // Revoked after the click, so the browser has already taken the URL for the download.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
