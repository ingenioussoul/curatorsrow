// The standard every piece and home is chosen by. Public wording; Christopher's
// internal version ends more firmly, on purpose.
export const QUESTIONS = [
  "Does this deserve to exist?",
  "Would we still be proud of this in ten years?",
  "Does it reflect craftsmanship?",
  "Does it simplify rather than complicate?",
  "Would someone feel this was done with care?",
];
export const NUMERALS = ["I", "II", "III", "IV", "V"];

export const standardPage = () => `
  <header><div><h1>The standard</h1><p>A feeling only matters if it survives contact with something real.</p></div></header>
  <p class="std-why">Nothing on Curators Row is listed by default. Every piece and every home is chosen by hand, by invited curators and collectors, and held up to these five questions first.</p>
  <style>
    .std-why{max-width:60ch;margin:22px 0 4px;font-size:16px;color:var(--ink)}
    .std{list-style:none;margin:22px 0 0;padding:0;max-width:68ch;border-top:1px solid var(--line)}
    .std li{display:grid;grid-template-columns:48px 1fr;align-items:baseline;padding:16px 0;border-bottom:1px solid var(--line)}
    .std span{font-size:14px;color:var(--olive-d);letter-spacing:.12em}
    .std q{font-size:16px;quotes:none}
    .std-end{max-width:68ch;padding:30px 0 56px}.std-end p{margin:0 0 8px;font-size:16px;max-width:none;color:var(--ink)}.std-end p+p{font-style:italic;color:var(--muted)}
  </style>
  <ol class="std">${QUESTIONS.map((q, i) => `<li><span>${NUMERALS[i]}</span><q>${q}</q></li>`).join("")}</ol>
  <div class="std-end"><p>These are the questions behind every piece and every home chosen.</p><p>This is recognition, by feeling.</p></div>`;

// The page an invite link opens: who we are, why they were asked, and how it works, before they step in.
const escHtml = (t: string) => t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

// who: the invitee's first name and the note written for them, when known.
export const welcomePage = (form: string, who?: { first: string; note: string | null; from: string }) => `
  <header><div><h1>You were chosen</h1><p>${who ? `An invitation for ${escHtml(who.first)}` : "An invitation to Curators Row"}</p></div></header>
  <div class="prose wel">
    <p>Curators Row is a small, invite-only place for pieces and homes that are worth keeping. There is no public sign-up. Every person here was asked in by name.</p>
    <h2>Why you</h2>
    ${who?.note
      ? `<p class="wel-note-from">${escHtml(who.note).replace(/\n/g, "<br>")}</p><p class="wel-sign">${escHtml(who.from)}</p>`
      : `<p>You were invited because of your eye. The things you choose, and the way you live with them, already meet the standard we hold here. We would rather have a few people with real taste than a crowded room.</p>`}
    <h2>The standard</h2>
    <p>A feeling only matters if it survives contact with something real. Every piece and every home is held up to five questions first.</p>
    <ol class="std">${QUESTIONS.map((q, i) => `<li><span>${NUMERALS[i]}</span><q>${q}</q></li>`).join("")}</ol>
    <h2>How it works</h2>
    <p>You open your own channel and add the pieces you would stand behind. You don't have to sell anything. Many people simply show their collection, and that is just as welcome here.</p>
    <p>If you do choose to sell a piece, buyers ask about it, we invite them to purchase, and you keep the larger share of each sale, paid straight to you. No listings by default, no noise.</p>
    <div class="wel-go">${form}<p class="wel-note">No password. This keeps you signed in on this device.</p></div>
  </div>
  <style>
    .wel h2{margin-top:30px}
    .prose .wel-note-from{font-style:italic}
    .prose .wel-sign{color:var(--muted);font-size:14px}
    .wel .std{list-style:none;margin:14px 0 0;padding:0;border-top:1px solid var(--line)}
    .wel .std li{display:grid;grid-template-columns:48px 1fr;align-items:baseline;padding:14px 0;border-bottom:1px solid var(--line);margin:0}
    .wel .std span{font-size:14px;color:var(--olive-d);letter-spacing:.12em}
    .wel .std q{font-size:16px;quotes:none}
    .wel-go{margin-top:34px;padding-top:24px;border-top:1px solid var(--line)}
    .prose .wel-note{font-size:14px;color:var(--muted);margin-top:12px}
  </style>`;
