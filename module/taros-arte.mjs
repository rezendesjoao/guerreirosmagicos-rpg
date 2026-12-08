/**
 * The look of the Tarôs do Destino (user's request, 2026-12-08: the cards in the compendium, with background pictures
 * in the creator). No pictures came with the cards, so each one gets its own: two colors, an emblem (a Font Awesome
 * icon, drawn big and faint behind the text) and its arcana number. Pure data, read by the wizard and by
 * tools/build.mjs (the journal "Cartas do Destino").
 */

/** name → [roman number, emblem, color of the top, color of the bottom, color of the glow]. */
export const TAROT_ART = {
  "O Tolo": ["0", "fa-person-hiking", "#fdf6d8", "#f2c46b", "#c98a1b"],
  "O Mágico": ["I", "fa-wand-magic-sparkles", "#efe4ff", "#a98af0", "#6a3fd1"],
  "A Sacerdotisa": ["II", "fa-moon", "#e6ecff", "#8ea6e6", "#2e4fa8"],
  "A Imperatriz": ["III", "fa-seedling", "#eafbe6", "#9ed98a", "#3f8f2e"],
  "O Imperador": ["IV", "fa-crown", "#fff1df", "#e9a35a", "#a4551b"],
  "O Hierofante": ["V", "fa-book-bible", "#f6efe6", "#cdb08a", "#7a5a32"],
  "Os Enamorados": ["VI", "fa-heart", "#ffe8ef", "#f29ab5", "#c2335f"],
  "O Carro": ["VII", "fa-horse-head", "#e6f4ff", "#7fb7e6", "#1f6aa8"],
  "A Justiça": ["VIII", "fa-scale-balanced", "#f3f3f3", "#bdbdbd", "#5f5f6f"],
  "O Eremita": ["IX", "fa-lightbulb", "#f1ece2", "#b8a37e", "#5e4a2b"],
  "A Força": ["XI", "fa-hand-fist", "#ffe9e1", "#f08a6a", "#b23a1c"],
  "A Morte": ["XIII", "fa-skull", "#e9e7ef", "#8b86a3", "#2e2a40"],
  "O Enforcado": ["XII", "fa-person-falling", "#e5f1ef", "#86b8ad", "#2c6b5e"],
  "O Diabo": ["XV", "fa-link", "#f6e1e1", "#b35a5a", "#5a1414"],
  "O Relâmpago": ["XVI", "fa-bolt-lightning", "#fffbe0", "#f0d860", "#8f7a0c"],
  "O Anjo": ["XX", "fa-dove", "#f7fbff", "#cfe3f7", "#6e9ccc"],
  "O Sol": ["XIX", "fa-sun", "#fff6d6", "#ffc94a", "#d88a00"],
  "A Lua": ["XVIII", "fa-moon", "#e4e8f7", "#8e97c9", "#33397a"],
  "A Estrela": ["XVII", "fa-star", "#eef0ff", "#b7b2f2", "#5b4fc7"],
  "O Mundo": ["XXI", "fa-earth-americas", "#e5f7f1", "#7fd1b5", "#1e7d5e"],
  "As Tecelãs": ["X", "fa-dharmachakra", "#f5eaff", "#c99be8", "#7a3aa8"]
};

/** The art of a card: { num, icon, top, bottom, glow } (a plain one for a card that is not in the list). */
export function tarotArt(name) {
  const [num, icon, top, bottom, glow] = TAROT_ART[String(name ?? "").trim()] ?? ["", "fa-sun", "#f4f2ff", "#dfe6ff", "#6a6fb0"];
  return { num, icon, top, bottom, glow };
}

/** The face of a card as HTML with inline styles (for the journal, where the system's CSS may not reach). */
export function tarotFaceHTML(name, text) {
  const a = tarotArt(name);
  const paragraphs = String(text ?? "").split("\n").filter(Boolean).map(p => `<p>${p}</p>`).join("");
  return `<div style="position:relative;overflow:hidden;max-width:520px;margin:0 auto 12px;padding:22px 26px;border-radius:14px;border:2px solid ${a.glow};`
    + `background:linear-gradient(180deg,${a.top},${a.bottom});box-shadow:inset 0 0 0 6px #ffffff55, 0 0 18px ${a.glow}55;color:#1a1a2e">`
    + `<i class="fa-solid ${a.icon}" style="position:absolute;right:-10px;bottom:-20px;font-size:190px;color:${a.glow};opacity:.18"></i>`
    + `<p style="text-align:center;margin:0;font-size:18px;color:${a.glow};letter-spacing:2px">${a.num}</p>`
    + `<h2 style="text-align:center;margin:2px 0 10px;border:0;color:#1a1a2e">${name}</h2>`
    + `<div style="position:relative">${paragraphs}</div></div>`;
}
