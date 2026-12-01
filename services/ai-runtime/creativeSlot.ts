/** Shared by audio and video. A generation owns the slot until its process closes. */
export class CreativeSlot {
  private owner: symbol | null = null;
  acquire() {
    if (this.owner) return null;
    const owner = Symbol('creative-render');
    this.owner = owner;
    return () => { if (this.owner === owner) this.owner = null; };
  }
}
export const creativeSlot = new CreativeSlot();
