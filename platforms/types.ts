export type Visibility = "private" | "unlisted" | "public";
export interface Token { access: string; refresh: string; expires: number }
export interface Upload {
  token: Token; saveToken(t: Token): void;
  file: string; captions: string; title: string; description: string; tags: string[]; language: string;
  visibility: Visibility; kids: boolean; ai: boolean;
  /** When it opens to everyone, in ISO 8601. Until then it stays private. */
  at: string | null;
  /** Where an interrupted upload left off. Saving both is what avoids publishing the same video twice. */
  session: string | null; saveSession(s: string | null): void;
  videoId: string | null; saveVideo(id: string, url: string, visibility: Visibility): void;
  notify(m: string): void;
}
/** To add a platform, implement this and list it in publishers.ts. */
export interface Publisher {
  /** What is missing to use it, or null when it is ready. */
  ready(): string | null;
  authorizeUrl(o: { redirect: string; state: string; verifier: string }): string;
  connect(o: { redirect: string; code: string; verifier: string }): Promise<{ token: Token; name: string }>;
  upload(u: Upload): Promise<void>;
  /** Changes when a private video opens to everyone. Null leaves it private. False means it isn't there any more. */
  schedule(u: Pick<Upload, "token" | "saveToken">, videoId: string, at: string | null): Promise<boolean>;
}
