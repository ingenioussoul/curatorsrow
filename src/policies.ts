import { esc } from "./views.js";

// Plain-language policies. Drafted for review: have a qualified person read them before launch.
export const POLICY_UPDATED = "December 20, 2026";
const SUPPORT = process.env.SUPPORT_EMAIL ?? "hello@curatorsrow.com";
const mail = `<a href="mailto:${esc(SUPPORT)}">${esc(SUPPORT)}</a>`;

type Part = { id: string; title: string; intro: string; body: string };
const doc = (id: string, title: string, intro: string, body: string): Part => ({ id, title, intro, body });

const refunds = doc("refunds", "Refunds",
  "What happens if something goes wrong with a piece you bought.",
  `<h2>The short version</h2>
  <p>If a piece arrives damaged, isn't what the curator described, or never arrives, you get your money back in full, including shipping. We refund you first and sort it out with the curator afterwards.</p>

  <h2>When we refund</h2>
  <ul>
    <li><b>It never arrived.</b> If your piece hasn't arrived and the curator can't show it has shipped or is on its way, we refund you.</li>
    <li><b>It arrived damaged.</b> Photograph the damage and the packaging and tell us within 14 days of delivery.</li>
    <li><b>It isn't as described.</b> If the piece differs materially from the photos or description, tell us within 14 days of delivery.</li>
  </ul>

  <h2>Changed your mind</h2>
  <p>Every piece here is one of a kind, so we don't accept returns for a change of mind unless the curator has agreed to one. Please ask your questions before you buy: every piece page has an "Inquire about this piece" form, and every piece is sold by a private invitation to purchase.</p>

  <h2>How to ask for a refund</h2>
  <p>Email ${mail} with the name of the piece and a short description of the problem, plus photos if it is damaged. We usually reply within two business days.</p>

  <h2>How you get paid back</h2>
  <p>Refunds go back to the card you paid with. Your bank usually takes 5 to 10 business days to show it. We may refund part of an order, for example if a piece has minor damage you'd rather keep. You'll get an email each time we refund you.</p>

  <h2>Shipping</h2>
  <p>Curators ship their own pieces and set their own shipping price, which you see before you pay. Large pieces can take longer to arrive than small ones, so check the curator's note on the piece page, or ask them.</p>`);

const privacy = doc("privacy", "Privacy",
  "What we collect, why, and who else sees it.",
  `<h2>The short version</h2>
  <p>We collect what we need to run the marketplace and nothing more. We don't sell your information, and we don't run advertising or tracking scripts.</p>

  <h2>What we collect</h2>
  <ul>
    <li><b>If you follow a collection:</b> your email address, so we can confirm your follow and send the collection's daily update. Every update has an unsubscribe link.</li>
    <li><b>If you inquire about a piece:</b> your name, email, phone (if you give it) and message, read by Curators Row so we can reply. Inquiries about a home go to its listing curator.</li>
    <li><b>If you buy a piece:</b> your name, email, and shipping address, which we pass to the curator so they can ship it. Your card details go to Stripe, our payment provider. We never see or store your card number.</li>
    <li><b>If you are a curator:</b> your name, email, your collections and photos, and your sales. Your identity and bank details are collected and held by Stripe so you can be paid.</li>
  </ul>

  <h2>Who else sees it</h2>
  <p>A few companies process data for us, only to run the service:</p>
  <ul>
    <li><b>Stripe</b> handles payments and curator payouts.</li>
    <li><b>Resend</b> sends our emails.</li>
    <li><b>Railway</b> hosts the site and stores photos.</li>
    <li><b>Neon</b> hosts our database.</li>
  </ul>
  <p>A curator sees the name, email and shipping address of people who buy from them, and the inquiries sent about their homes. We may also share information if the law requires it.</p>

  <h2>Cookies</h2>
  <p>Curators get a sign-in cookie so they stay signed in on their device. Buyers and visitors don't need one. We don't use advertising or analytics cookies.</p>

  <h2>How long we keep it</h2>
  <p>We keep order records for as long as tax and accounting rules require. Follower emails are kept until you unsubscribe. Other information is kept while it is needed to run the service.</p>

  <h2>Your choices</h2>
  <p>You can unsubscribe from any collection with the link in its emails. To see, correct or delete the information we hold about you, email ${mail}. We'll act on it unless we must keep something for legal or accounting reasons.</p>`);

const terms = doc("terms", "Terms",
  "The rules for using Curators Row, as a visitor, a buyer or a curator.",
  `<h2>What Curators Row is</h2>
  <p>Curators Row is an invite-only marketplace for home furnishings and lighting, operated by Ingenious Soul. Curators, who are independent sellers and not employees or agents of ours, list pieces in collections. We provide the site, the checkout and the emails.</p>

  <h2>For everyone</h2>
  <ul>
    <li>Use the site lawfully and honestly. Don't try to break it, scrape it at scale, or use it to send spam.</li>
    <li>We may suspend or remove anyone who misuses it, and we may change or stop the service. We'll try to give notice when we can.</li>
  </ul>

  <h2>For buyers</h2>
  <ul>
    <li>When you buy, you are buying from the curator, and we process the payment on their behalf. Prices and shipping are shown before you pay.</li>
    <li>Pieces are one of a kind, and every piece is offered by invitation. After you inquire, you may receive a private invitation to purchase, which holds the piece for you for 48 hours at its listed price. The sale is final once payment succeeds, subject to our <a href="#refunds">refund policy</a>.</li>
    <li>Your payment is handled by Stripe and is subject to Stripe's terms.</li>
  </ul>

  <h2>For curators</h2>
  <ul>
    <li><b>By invitation.</b> Curators join by invitation and may not share their sign-in link.</li>
    <li><b>Your pieces.</b> You must own, or have the right to sell, every piece you list. Photos and descriptions must be accurate and your own, and you must not list counterfeit, stolen, illegal or recalled items.</li>
    <li><b>Your content.</b> You keep ownership of your photos and text. You give us permission to display them on Curators Row and in our emails so we can sell your pieces.</li>
    <li><b>Payouts.</b> Payments are processed by Stripe. To be paid you must create a Stripe account through Curators Row and accept Stripe's Connected Account Agreement.</li>
    <li><b>Our fee.</b> We keep 25% of each sale, calculated on the piece price only. You keep all of the shipping charge, and the rest goes to your Stripe account. There is no sign-up or listing fee.</li>
    <li><b>Shipping.</b> You ship each sold piece promptly and carefully, at your own cost covered by the shipping price you set. Add tracking when you mark it shipped. You are responsible for packing it well. You may use any shipper. For local pieces we recommend <a href="https://lugg.com">Lugg</a>; for larger or fragile pieces, we work with The Art of Moving for furniture and JV Chandelier Services for chandeliers and lighting. Email ${mail} and we'll connect you.</li>
    <li><b>Refunds and disputes.</b> If a buyer is refunded or disputes a payment, we refund the buyer first. If the problem was caused by the curator, for example a piece that was damaged by poor packing, never shipped, or not as described, we may recover that amount, or part of it, from your payout or Stripe balance. If it wasn't your fault, we may cover the cost ourselves.</li>
    <li><b>Taxes.</b> You are responsible for the taxes on your sales. Stripe may report your earnings as the law requires.</li>
  </ul>

  <h2>Our responsibility</h2>
  <p>We work to keep the site running and the payments safe, but we provide it as is, and we aren't a party to the sale between a curator and a buyer. To the extent the law allows, we aren't liable for indirect or consequential losses, and our total liability for any claim is limited to the fees we earned on the order involved.</p>

  <h2>Changes and law</h2>
  <p>We may update these terms, and we'll post the new version here with its date. Continuing to use Curators Row means you accept it. These terms are governed by the laws of the State of Texas.</p>`);

// Terms, privacy and refunds on one page. The old addresses redirect to their section.
export const finePrintPage = (homes?: { brokerage: string; license: string }) => `
  <header><div><h1>The fine print</h1><p>Terms, privacy and refunds, in plain language.</p></div></header>
  <nav class="fp-nav">${[terms, privacy, refunds].map((x) => `<a href="#${x.id}">${x.title}</a>`).join("")}</nav>
  <div class="prose">${[terms, privacy, refunds].map((x) => `
    <section class="fp" id="${x.id}"><h2>${x.title}</h2><p class="fp-intro">${x.intro}</p>${x.body.replace(/<(\/?)h2>/g, "<$1h3>")}</section>`).join("")}
  ${homes ? `<section class="fp" id="homes"><h2>Homes and referrals</h2><p>Curators Row doesn't sell homes. Christopher James is a licensed Texas real estate agent with ${homes.brokerage}, license #${homes.license}. When you inquire about a home, he introduces you to the listing agent, and he may be paid a referral fee by that agent's brokerage.</p></section>` : ""}
  <p class="fine">Last updated ${POLICY_UPDATED}. Questions: ${mail}.</p></div>`;
