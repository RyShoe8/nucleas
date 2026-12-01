/* Host adapter for pinned Craft web builds. Native Save still downloads for the user;
   Nucleas command exports are captured only while a host operation holds capture=true. */
(() => {
  const pending = new Map();
  let generation = 0;
  const original = HTMLAnchorElement.prototype.click;
  window.nucleasVideoOutput = {
    capture: false,
    names: () => [...pending.keys()],
    take: async name => { const result = pending.get(name); pending.delete(name); if (!result) throw Error('Render output is unavailable.'); return result; },
    clear: () => { generation++; pending.clear(); },
  };
  HTMLAnchorElement.prototype.click = function () {
    if (window.nucleasVideoOutput.capture && this.download && this.href.startsWith('blob:')) {
      const name = this.download;
      const started = generation;
      if (pending.size >= 4) pending.delete(pending.keys().next().value);
      const saved = fetch(this.href).then(r => r.blob()).then(blob => {
        if (blob.size > 500 * 1024 * 1024) throw Error('Render exceeds 500 MB. Export a shorter sequence or lower resolution.');
        return blob;
      });
      // Craft creates an empty sink first and later writes the finished file under the same name.
      saved.then(blob => { if (started === generation && blob.size > 0) pending.set(name, Promise.resolve(blob)); }).catch(() => { if (started === generation) pending.set(name, saved); }); return;
    }
    return original.call(this);
  };
  addEventListener('pagehide', () => pending.clear());
})();
