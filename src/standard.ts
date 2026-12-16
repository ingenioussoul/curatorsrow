// The standard every piece and home is chosen by. Public wording; Christopher's
// internal version ends more firmly, on purpose.
const QUESTIONS = [
  "Does this deserve to exist?",
  "Would we still be proud of this in ten years?",
  "Does it reflect craftsmanship?",
  "Does it simplify rather than complicate?",
  "Would someone feel this was done with care?",
];
const NUMERALS = ["I", "II", "III", "IV", "V"];

export const standardPage = () => `
  <header><div><h1>The standard</h1><p>A feeling only matters if it survives contact with something real.</p></div></header>
  <style>
    .std{list-style:none;margin:0;padding:8px 0 0;max-width:68ch}
    .std li{display:grid;grid-template-columns:48px 1fr;align-items:baseline;padding:22px 0;border-bottom:1px solid var(--line)}
    .std span{font-size:15px;color:var(--olive-d);letter-spacing:.12em}
    .std q{font-size:22px;quotes:none}
    .std-end{max-width:68ch;padding:30px 0 56px}.std-end p{margin:0 0 8px;font-size:17px;max-width:none;color:var(--ink)}.std-end p+p{font-style:italic;color:var(--muted)}
  </style>
  <ol class="std">${QUESTIONS.map((q, i) => `<li><span>${NUMERALS[i]}</span><q>${q}</q></li>`).join("")}</ol>
  <div class="std-end"><p>These are the questions behind every piece and every home chosen.</p><p>This is recognition, by feeling.</p></div>`;
