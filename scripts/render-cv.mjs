import { pathToFileURL } from "node:url";
import {
  cliCmds, cv, groups, interests, milestones, profile, projects, sideProjects, skills, work,
} from "../src/data/content.ts";

const command = profile.name.toUpperCase() + "(1)";
const workTitle = [work.team, work.role].filter(Boolean).join(" ");
const displayUrl = url => url.replace(/^https?:\/\/|\/$/g, "");
const stars = project => project.stars == null ? "" : " ★" + project.stars;
const main = projects.filter(project => project.cvDesc);
const side = sideProjects.filter(project => project.cvDesc).sort((a, b) => a.cvOrder - b.cvOrder);
const nameLine = `(${profile.alias} / ${profile.legalName} · ${profile.kana})`;
const links = [profile.github, profile.blogPublic, profile.twitter];
const host = "zm.md";

export function renderMarkdown() {
  const link = url => `[${displayUrl(url)}](${url})`;
  const experience = [
    { date: milestones[0].year, title: `${workTitle} — ${work.company}${work.companyZh ? "（" + work.companyZh + "）" : ""}` },
    { date: milestones[1].year, title: `${profile.role} — ${groups.thu} @ THU · ${groups.pkuDisplay} @ PKU` },
    ...cv.education,
  ];
  const entries = list => list.map(project => {
    const description = project.cvDesc.replace(/ \(([^()]*)\)$/, "（$1）");
    return `- **[${project.name}](${project.url})**${stars(project)} — ${description}`;
  }).join("\n");
  return [
    `# ${profile.name} — ${profile.alias} / ${profile.legalName}`,
    `**${profile.role} · ${profile.cvTagline}** · ${profile.motto}`,
    `> ${profile.role} at ${cv.research} · Pwner@${groups.ctf} (retired) & PKUCC`,
    `- 📧 ${profile.email} · 🐙 ${link(profile.github)} · ✍️ ${link(profile.blogPublic)} · 🐦 ${link(profile.twitter)}\n- 🔐 GPG: \`${profile.gpg}\``,
    "## Experience / Education",
    ["| 时间 | 经历 |", "| --- | --- |", ...experience.map(row => `| ${row.date} | ${row.title} |`)].join("\n"),
    "## Interests", interests.map(i => `- **${i.title}** — ${i.cvDesc}`).join("\n"),
    "## Projects", entries(main), "## Side Quests", entries(side),
    "## Skills", skills.map(s => `- **${s.group}**: ${s.items.join(" / ")}`).join("\n"),
    `---\n*${host} · ${cv.year}*\n`,
  ].join("\n\n");
}

const text = text => ({text});
const row = (text, detail, kind = "project") => ({text, detail, kind});
const section = (title, rows) => ({title, rows});
const jobs = [
  `${profile.role} — ${cv.research}`, `${workTitle} @ ${work.company}`,
  cv.academic, `PWNer @ ${groups.ctf} (retired) — ${cv.competitions}`, cv.focus,
];
const environment = [
  ["LANG", skills[0].items], ["TOOLS", skills[1].items.slice(0, 3)],
  ["OS", skills[2].items.slice(0, 2)], ["WEB", skills[3].items],
];
const seeAlso = "curl(1), wget(1), zm.md(1)";
const synopsisCommands = [cliCmds[0].cmd, cliCmds[1].cmd, `curl -L ${host}/pdf`];

export function pdfModel() {
  const pdfDescriptions = ["这份简历的纯文本版", "Markdown 版", "PDF 版（你在看的这个）"];
  return {command, year: cv.year, author: profile.name, sections: [
    section("NAME", [text(cv.nameLine), text(nameLine)]),
    section("SYNOPSIS", [...synopsisCommands.map((cmd, i) => text(cmd.padEnd(i === 0 ? 23 : 24) + pdfDescriptions[i])),
      text("浏览器打开 https://zm.md    主页本体 ★")]),
    section("DESCRIPTION", jobs.map(value => ({text: value, kind: "item"}))),
    section("PROJECTS", main.map(p => row(p.name + stars(p), p.cvDesc.replace(" → ", " -> ")))),
    section("SIDE QUESTS", side.map(p => row(p.name, p.cvDesc))),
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
  const ttyDescriptions = ["这份纯文本简历（你正在看）", "Markdown 版本", "PDF 版本（302 重定向）"];
  const projectsAt = (entries, width) => entries.map(p => {
    const label = p.name + stars(p);
    return label + " ".repeat(Math.max(2, width - label.length)) + (p.terminalDesc ?? p.cvDesc);
  });
  append("NAME", [cv.nameLine, nameLine]);
  append("SYNOPSIS", [...synopsisCommands.map((cmd, i) => cyan(cmd) + " ".repeat(Math.max(2, 24 - cmd.length)) + ttyDescriptions[i]),
    "浏览器打开 " + underline("https://zm.md") + "   主页本体 ✦"]);
  append("DESCRIPTION", jobs.map(value => "· " + value));
  append("PROJECTS", projectsAt(main, 23));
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
