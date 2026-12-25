import { UsageError } from "../core/types.ts";
export type Visibility = "private" | "unlisted" | "public";
export interface Token { access: string; refresh: string; expires: number; /** The account inside a service such as Buffer, and how many posts can wait there. */ account?: string; organization?: string; limit?: number }
/** An account the person already connected in a service that posts for the factory. "problem" says why it can't be used yet. */
export interface Outside { id: string; platform: string; name: string; organization: string; limit: number; problem: string | null; /** Address of the picture of the account. */ photo: string | null }
/** The service has no room for one more post now. It isn't a failure: the post goes later. */
export class Full extends UsageError {}
/** What happened to a post after its date. */
export type Look = { state: "waiting" | "gone" } | { state: "sent"; url: string | null } | { state: "error"; detail: string };
export interface Upload {
  token: Token; saveToken(t: Token): void;
  file: string; captions: string; title: string; description: string; tags: string[]; language: string;
  visibility: Visibility; kids: boolean; ai: boolean;
  /** When it opens to everyone, in ISO 8601. Until then it stays private. */
  at: string | null;
  /** Where an interrupted upload left off. Saving both is what avoids publishing the same video twice. */
  session: string | null; saveSession(s: string | null): void;
  videoId: string | null; saveVideo(id: string, url: string | null, visibility: Visibility): void;
  notify(m: string): void;
}
/** To add a platform, implement this and list it in publishers.ts. */
export interface Publisher {
  /** What is missing to use it, or null when it is ready. */
  ready(): string | null;
  /** Only for platforms where the person gives access on the platform's own page. */
  authorizeUrl?(o: { redirect: string; state: string; verifier: string }): string;
  connect?(o: { redirect: string; code: string; verifier: string }): Promise<{ token: Token; name: string }>;
  /** Address of the picture of the account. */
  photo?(u: Pick<Upload, "token" | "saveToken">): Promise<string | null>;
  /** Only for platforms reached through a service: the accounts connected there, whether a post went out, and that it has no private posts. */
  outside?(): Promise<Outside[]>;
  look?(id: string): Promise<Look>;
  onlyPublic?: boolean;
  upload(u: Upload): Promise<void>;
  /** Changes when a private video opens to everyone. Null leaves it private, or takes it back. False means it isn't there any more. */
  schedule(u: Pick<Upload, "token" | "saveToken">, videoId: string, at: string | null): Promise<boolean>;
  /** Opens a private video to everyone right away. False means it isn't there any more. Without it, the post is taken back and sent again. */
  open?(u: Pick<Upload, "token" | "saveToken">, videoId: string): Promise<boolean>;
}
