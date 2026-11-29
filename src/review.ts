import fs from "node:fs";
import path from "node:path";

/**
 * When is the memory due a review?
 *
 * A review is the agent reading through the indexes and grouping memories that
 * naturally belong together. There is no fixed size at which a folder must be
 * split; instead firefly asks for a review after enough new memories have been
 * saved that there may be something to sort.
 */

/** New memories since the last review before another is suggested. */
export const REVIEW_AFTER = 10;

export class ReviewClock {
  private createdSince = 0;
  private reviewedAt: string | null = null;

  constructor(private readonly file: string) {
    try {
      const saved = JSON.parse(fs.readFileSync(file, "utf8")) as { createdSince?: unknown; reviewedAt?: unknown };
      if (typeof saved.createdSince === "number" && saved.createdSince > 0) this.createdSince = Math.floor(saved.createdSince);
      if (typeof saved.reviewedAt === "string") this.reviewedAt = saved.reviewedAt;
    } catch {
      // Never reviewed, nothing counted yet.
    }
  }

  /** A new memory was saved. */
  created(): void {
    this.createdSince++;
    this.save();
  }

  /** How many new memories are waiting to be looked over, or 0 when no review is due. */
  get due(): number {
    return this.createdSince >= REVIEW_AFTER ? this.createdSince : 0;
  }

  /** The memory has just been reviewed. */
  done(): void {
    this.createdSince = 0;
    this.reviewedAt = new Date().toISOString();
    this.save();
  }

  get lastReviewedAt(): string | null {
    return this.reviewedAt;
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, `${JSON.stringify({ createdSince: this.createdSince, reviewedAt: this.reviewedAt })}\n`);
    } catch {
      // Keeping count must never get in the way of the memory.
    }
  }
}
