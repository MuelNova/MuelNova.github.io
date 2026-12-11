import { pathToFileURL } from "node:url";
import {
  cliCmds, cv, heroRole, interests, profile, projects, sideProjects, skills,
} from "../src/data/content.ts";

const command = profile.name.toUpperCase() + "(1)";
const displayUrl = url => url.replace(/^https?:\/\/|\/$/g, "");
const stars = project => project.stars == null ? "" : " ★" + project.stars;
const side = sideProjects.filter(project => project.cvOrder != null).sort((a, b) => a.cvOrder - b.cvOrder);
const nameLine = `(${profile.alias} / ${profile.legalName} · ${profile.kana})`;
const links = [profile.github, profile.blogPublic, profile.twitter];
const host = "zm.md";

export function renderMarkdown() {
  const link = url => `[${displayUrl(url)}](${url})`;
  const entries = list => list.map(project =>
    `- **[${project.name}](${project.url})**${stars(project)} — ${project.cvDesc ?? project.desc}`
  ).join("\n");
  const timeline = rows => ["| Dates | Role or degree | Organization |", "| --- | --- | --- |",
    ...rows.map(entry => `| ${entry.year} | ${entry.title} | ${entry.desc} |`),
  ].join("\n");
  return [
    `# ${profile.name} — ${profile.alias} / ${profile.legalName}`,
    `**${heroRole}** · ${profile.cvTagline} · ${profile.motto}`,
    `- 📧 ${profile.email} · 🐙 ${link(profile.github)} · ✍️ ${link(profile.blogPublic)} · 🐦 ${link(profile.twitter)}\n- 🔐 GPG: \`${profile.gpg}\``,
    "## Experience and education", timeline([...cv.experience, ...cv.education]),
    cv.internshipNote, cv.ctfResult,
    "## Interests", interests.map(i => `- **${i.title}** — ${i.desc}`).join("\n"),
    "## Projects", entries(projects), "## Side Quests", entries(side),
    "## Skills", skills.map(s => `- **${s.group}**: ${s.items.join(" / ")}`).join("\n"),
    `---\n*${host} · ${cv.year}*\n`,
  ].join("\n\n");
}

const text = text => ({text});
const row = (text, detail, kind = "project") => ({text, detail, kind});
const section = (title, rows) => ({title, rows});
const environment = [
  ["LANG", skills[0].items], ["TOOLS", skills[1].items.slice(0, 3)],
  ["OS", skills[2].items.slice(0, 2)], ["WEB", skills[3].items],
];
const seeAlso = "curl(1), wget(1), zm.md(1)";
const synopsis = [
  [cliCmds[0].cmd, "Read the CV in your terminal"],
  [cliCmds[1].cmd, "Read the Markdown version"],
  [`curl -L ${host}/pdf`, "Download the PDF"],
];
const homeUrl = `https://${host}`;

export function pdfModel() {
  return {command, year: cv.year, author: profile.name, sections: [
    section("NAME", [text(cv.nameLine), text(nameLine)]),
    section("SYNOPSIS", [...synopsis.map(([cmd, note]) => text(cmd.padEnd(24) + note)),
      text(homeUrl.padEnd(24) + "Open the homepage in a browser")]),
    section("DESCRIPTION", cv.description.map(value => ({text: value, kind: "item"}))),
    section("PROJECTS", projects.map(p => row(p.name + stars(p), p.cvDesc ?? p.desc))),
    section("SIDE QUESTS", side.map(p => row(p.name, p.cvDesc ?? p.desc))),
    section("ENVIRONMENT", environment.map(([name, items]) => row(name, items.join(", ")))),
    section("FILES", [text(displayUrl(profile.github)), text(displayUrl(profile.blogPublic) + "          " + cv.blogNote),
      text(displayUrl(profile.twitter)), text(profile.email), text("GPG  " + profile.gpg)]),
    section("SEE ALSO", [text(seeAlso)]),
  ]};
}

const banner = `  ███╗   ███╗██╗   ██╗███████╗██╗        ███╗   ██╗ ██████╗ ██╗   ██╗ █████╗
  ████╗ ████║██║   ██║██╔════╝██║        ████╗  ██║██╔═══██╗██║   ██║██╔══██╗
  ██╔████╔██║██║   ██║█████╗  ██║        ██╔██╗ ██║██║   ██║██║   ██║███████║
  ██║╚██╔╝██║██║   ██║██╔══╝  ██║        ██║╚██╗██║██║   ██║╚██╗ ██╔╝██╔══██║
  ██║ ╚═╝ ██║╚██████╔╝███████╗███████╗   ██║ ╚████║╚██████╔╝ ╚████╔╝ ██║  ██║
  ╚═╝     ╚═╝ ╚═════╝ ╚══════╝╚══════╝   ╚═╝  ╚═══╝ ╚═════╝   ╚═══╝  ╚═╝  ╚═╝`;
const reset = "\x1b[0m";
const bold = s => "\x1b[1m" + s + reset;
const cyan = s => "\x1b[38;5;87m" + s + reset;
const underline = s => "\x1b[4m" + s + reset;

export function renderText() {
  const blocks = [];
  const append = (heading, lines) => blocks.push(["  " + bold(heading), ...lines.map(line => "      " + line)].join("\n"));
  const projectsAt = (entries, width) => entries.map(p => {
    const label = p.name + stars(p);
    return label + " ".repeat(Math.max(2, width - label.length)) + (p.cvDesc ?? p.desc);
  });
  append("NAME", [cv.nameLine, nameLine]);
  append("SYNOPSIS", [...synopsis.map(([cmd, note]) => cyan(cmd) + " ".repeat(Math.max(2, 24 - cmd.length)) + note),
    underline(homeUrl) + " ".repeat(24 - homeUrl.length) + "Open the homepage in a browser"]);
  append("DESCRIPTION", cv.description.map(value => "· " + value));
  append("PROJECTS", projectsAt(projects, 23));
  append("SIDE QUESTS", projectsAt(side, 16));
  append("ENVIRONMENT", environment.map(([name, items]) => name.padEnd(12) + items.join(", ")));
  append("FILES", [...links.map(url => underline(displayUrl(url)) + (url === profile.blogPublic ? "          " + cv.blogNote : "")),
    profile.email, "GPG  " + profile.gpg]);
  append("SEE ALSO", [seeAlso]);
  const head = `  ${command}                   User Commands                  ${command}`;
  const foot = `${host}(1)                      ${cv.year}                         ${command}`;
  return `\x1b[1m\x1b[38;5;213m\n${banner}\n${reset}\n${head}\n\n${blocks.join("\n\n")}\n\n${foot}\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === "--pdf-model") console.log(JSON.stringify(pdfModel()));
  else throw Error("Usage: node scripts/render-cv.mjs --pdf-model");
}
