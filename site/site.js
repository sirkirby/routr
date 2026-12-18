const $ = (selector) => document.querySelector(selector);
const installs = document.querySelectorAll(".install");
const platforms = document.querySelectorAll(".tabs button");
function platform(index) {
  platforms.forEach((button, i) => {
    button.setAttribute("aria-pressed", i === index);
    installs[i].hidden = i !== index;
  });
}
platforms.forEach((button, i) => (button.onclick = () => platform(i)));
platform(navigator.platform.startsWith("Win") ? 1 : 0);
$(".tabs").hidden = false;
for (const block of installs) {
  const button = block.querySelector("button");
  const code = block.querySelector("code");
  button.hidden = false;
  button.onclick = async () => {
    try {
      await navigator.clipboard.writeText(code.textContent);
      button.textContent = "Copied";
    } catch {
      window.getSelection().selectAllChildren(code);
      button.textContent = "Selected";
    }
    setTimeout(() => (button.textContent = "Copy"), 1600);
  };
}
// Illustrative preferences only. Changing account capacity leaves the level and harness alone.
const examples = [
  ["Basic", "Set the export timeout to 30 seconds.", "Exact change specified", "GPT-6 Luna · low", "Haiku"],
  ["Standard", "Fix the nightly export timeout.", "Cause unknown", "GPT-6 Luna · medium", "Sonnet · medium"],
  ["Strong", "Prevent data loss during export retries.", "Data at risk", "GPT-6.1 Sol · high", "Opus · high"],
];
let limited = false,
  level = 1;
function capacity(atReserve) {
  limited = atReserve;
  const claude = $("#tool").selectedIndex === 1;
  const selected = claude ? 2 : Number(limited);
  const [label, brief, reason, codexModel, claudeModel] = examples[level];
  const accounts = ["Codex 1", "Codex 2", "Claude Code"];
  document.querySelectorAll("#levels button").forEach((b, i) => b.setAttribute("aria-pressed", i === level));
  $("#toggle").setAttribute("aria-pressed", limited);
  $("#choice").innerHTML =
    `<b>→ ${accounts[selected]}</b><span>${label} preset</span>${claude ? claudeModel : codexModel}`;
  $("#panel").innerHTML =
    `<div class="brief"><span>Example / personal subscriptions</span>
<strong>❯ ${brief}</strong>Jev · ${label} · ${reason}</div>
<svg viewBox="0 105 620 303" role="img" aria-label="Codex 1 has ${limited ? "reached its reserve" : "68% usable"}, Codex 2 has 42% usable. Claude Code has 24% usable.">
<defs>
<linearGradient id="chip" x2=".3" y2="1"><stop stop-color="#214865"/><stop offset=".48" stop-color="#0d2436"/><stop offset="1" stop-color="#06101e"/></linearGradient>
<radialGradient id="halo"><stop stop-color="#21e9ee" stop-opacity=".38"/><stop offset="1" stop-color="#21e9ee" stop-opacity="0"/></radialGradient>
</defs>
<path class="wire" stroke="#66beff" d="M31 116 V194 Q31 256 93 256 H130" style="filter:drop-shadow(0 0 6px #219bff)"/>
<path class="wire pulse" stroke="white" stroke-dasharray="10 320" d="M31 116 V194 Q31 256 93 256 H130"/>
<circle cx="31" cy="116" r="4" fill="#aedcff"/>
<circle cx="177" cy="256" r="166" fill="url(#halo)"/>
${accounts
  .map((name, i) => {
    const y = 158 + i * 98,
      start = 256 + (i - 1) * 26,
      on = i === selected,
      value = [limited ? 0 : 68, 42, 24][i];
    const color = on ? "#70ffdf" : i === 2 ? "#ffae78" : value ? "#76b5ff" : "#8292a0";
    const d = "M230 " + start + " C317 " + start + " 292 " + y + " 385 " + y;
    return `<g><path d="${d}" class="wire ${on ? "active" : ""}" stroke="${color}" opacity="${on ? 1 : 0.55}"/>
 ${on ? `<path class="wire pulse" d="${d}" stroke="white" stroke-dasharray="14 316"/>` : ""}
 <circle cx="385" cy="${y}" r="10" stroke="${color}" fill="#091928"/><circle cx="385" cy="${y}" r="5" class="${on ? "active" : ""}" fill="${color}"/>
 <text class="port" x="409" y="${y + 5}">${name}</text>
 <rect x="409" y="${y + 20}" width="74" height="7" fill="#30495c" rx="2"/>
 <rect x="409" y="${y + 20}" width="${0.74 * value}" height="7" fill="${color}" rx="2"/>
 <text x="491" y="${y + 29}" font-size="19" style="fill:${color}">${value ? value + "% usable" : "At reserve"}</text></g>`;
  })
  .join("")}
<g transform="translate(177 256)">
${[0, 90, 180, 270].map((a) => `<g transform="rotate(${a})"><path d="M-32 -71H35" stroke="#76b3cf" stroke-width="14" stroke-dasharray="3 10"/></g>`).join("")}
<rect x="-66" y="-63" width="132" height="136" rx="26" fill="#04111c" stroke="#49748b"/>
<rect x="-66" y="-66" width="132" height="132" rx="26" fill="url(#chip)" stroke="#69eaf9" stroke-width="2" style="filter:drop-shadow(0 0 8px #0bd1f7aa)"/>
<rect x="-59" y="-59" width="118" height="118" rx="20" fill="none" stroke="#36637c"/>
<circle cx="-43" cy="-42" r="3" fill="#73f3df"/>
<text y="11" text-anchor="middle" font-size="35" font-weight="bold" letter-spacing="-2">rout<tspan fill="#73f3df">r</tspan></text></g>
<text x="177" y="372" text-anchor="middle" class="legend">${label.toUpperCase()} WORK</text></svg>`;
}

document.querySelectorAll("#levels button").forEach(
  (button, i) =>
    (button.onclick = () => {
      level = i;
      capacity(limited);
    }),
);
$("#tool").onchange = () => capacity(limited);
$("#toggle").onclick = () => capacity(!limited);
capacity(false);
$(".instrument").hidden = false;
