/**
 * Mark ids ("m1") are numbered again in every brief, so they mean something only for the
 * brief that gave them. The page side clears notes by note id. This map keeps, for the last
 * brief the server returned, which note each mark id belongs to, and every note id any brief
 * of this session held, so a resolve can only ever name notes the agent was shown.
 */

export interface MarkRef {
  id: string;
  note: string;
}

export class MarkMap {
  private byMark = new Map<string, string>();
  private shown = new Set<string>();

  /** Take the marks of a new brief. The ids of the brief before are forgotten. */
  set(marks: readonly MarkRef[]): void {
    this.byMark = new Map(marks.map((m) => [m.id, m.note]));
    for (const m of marks) this.shown.add(m.note);
  }

  /** True when the last brief had this mark id. */
  has(id: string): boolean {
    return this.byMark.has(id);
  }

  /** The note of a mark id in the last brief. */
  note(id: string): string | undefined {
    return this.byMark.get(id);
  }

  /** Mark ids of the last brief, in its order. */
  ids(): string[] {
    return [...this.byMark.keys()];
  }

  /** True before the first brief, or when the last brief had no marks. */
  get empty(): boolean {
    return this.byMark.size === 0;
  }

  /** True when some brief of this session held the note. */
  wasShown(note: string): boolean {
    return this.shown.has(note);
  }

  /**
   * Note ids for mark ids of the last brief, each once, in the order first named. Two marks
   * of one note (a ring and the word beside it) give that note once. Ids the last brief did
   * not have come back in `unknown`.
   */
  notesFor(ids: readonly string[]): { notes: string[]; unknown: string[] } {
    const notes: string[] = [];
    const unknown: string[] = [];
    for (const id of ids) {
      const note = this.byMark.get(id);
      if (note === undefined) {
        if (!unknown.includes(id)) unknown.push(id);
      } else if (!notes.includes(note)) notes.push(note);
    }
    return { notes, unknown };
  }

  /** Mark ids of the last brief whose note is in the list. */
  marksOf(notes: readonly string[]): string[] {
    const set = new Set(notes);
    return this.ids().filter((id) => set.has(this.byMark.get(id)!));
  }
}
