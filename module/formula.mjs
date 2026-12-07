/**
 * Formulas easier to read and identical to roll (2026-12-07, "otimizar preview do ataque com armas"): after the
 * attributes go in, "2d8 + (8) + floor((8)/2)" becomes "2d8 + 12". Dice are never touched; numbers of one sum are added
 * up, numbers multiplied or divided exactly are worked out, and a sign after another one is folded ("+ -2" → "- 2").
 */

/** Split a sum at its own level (not inside parentheses) into terms, each with its sign ("+ 8", "- 2d6"…). */
function splitSum(s) {
  const terms = [];
  let depth = 0;
  let cur = "";
  for (const c of s) {
    if (c === "(") depth++;
    else if (c === ")") depth--;
    if ((depth === 0) && ((c === "+") || (c === "-")) && /[^\s+-]/.test(cur) && !/[*/]\s*$/.test(cur)) {
      terms.push(cur);
      cur = c;
      continue;
    }
    cur += c;
  }
  terms.push(cur);
  return terms.map(t => t.trim()).filter(Boolean);
}

/** Add up the plain numbers of a sum; the other terms stay in their order. */
function sumLevel(s) {
  const terms = splitSum(s);
  let constant = 0;
  let numbers = 0;
  const kept = [];
  for (const t of terms) {
    const m = t.match(/^([+-]?)\s*(\d+)$/);
    if (m) {
      constant += ((m[1] === "-") ? -1 : 1) * Number(m[2]);
      numbers++;
    } else kept.push(t);
  }
  if (numbers < (kept.length ? 1 : 2)) return s;
  if (!kept.length) return String(constant);
  let out = kept.map((t, i) => {
    const sign = /^[+-]/.test(t) ? t[0] : "+";
    const body = t.replace(/^[+-]\s*/, "");
    return (i === 0) ? `${sign === "-" ? "-" : ""}${body}` : ` ${sign} ${body}`;
  }).join("");
  if (constant) out += (constant > 0) ? ` + ${constant}` : ` - ${-constant}`;
  return out;
}

/** The tidy formula. */
export function tidyFormula(formula) {
  let s = String(formula ?? "").replace(/\s+/g, " ").trim();
  for (let i = 0; i < 16; i++) {
    const before = s;
    s = s
      .replace(/\+\s*-\s*/g, "- ").replace(/-\s*-\s*/g, "+ ").replace(/\+\s*\+\s*/g, "+ ")
      // "(8)" → "8"
      .replace(/\(\s*(-?\d+)\s*\)/g, (m, n) => String(Number(n)))
      // "floor(8/2)" → "4"
      .replace(/floor\(\s*(-?\d+)\s*\/\s*(\d+)\s*\)/g, (m, a, b) => String(Math.floor(Number(a) / Number(b))))
      // "4*2" → "8" (not the faces of a die: "d8*2" stays)
      .replace(/(^|[^\w.)])(\d+)\s*\*\s*(\d+)(?![\w.(])/g, (m, pre, a, b) => `${pre}${Number(a) * Number(b)}`)
      // "8/2" → "4" when exact
      .replace(/(^|[^\w.)])(\d+)\s*\/\s*(\d+)(?![\w.(*])/g, (m, pre, a, b) => ((Number(a) % Number(b)) ? m : `${pre}${Number(a) / Number(b)}`))
      // The sums inside parentheses with no parentheses in them
      .replace(/\(([^()]*)\)/g, (m, body) => `(${sumLevel(body)})`);
    s = sumLevel(s);
    if (s === before) break;
  }
  return s.replace(/\s+/g, " ").trim();
}
