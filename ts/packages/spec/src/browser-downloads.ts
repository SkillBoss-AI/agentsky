import { z } from "zod";

export const browserDownloadArguments = {
  download: z.object({ ref: z.string().regex(/^[1-9][0-9]*$/), file_path: z.string().min(1).max(4096), replace_existing: z.boolean().optional() }).strict(),
  downloads: z.object({}).strict(),
  download_status: z.object({ download_id: z.string().uuid() }).strict(),
  cancel_download: z.object({ download_id: z.string().uuid() }).strict(),
};
export const browserDownloadNames = Object.keys(browserDownloadArguments) as Array<keyof typeof browserDownloadArguments>;
export const browserDownloadName = z.enum(["download", "downloads", "download_status", "cancel_download"]);
