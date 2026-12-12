/**
 * content.ts —— 全站内容的唯一数据源。
 * 想改文案、加项目、换链接？只动这一个文件，组件不用碰。
 */

export const work = {
  company: "miHoYo",
  role: "Algorithm engineer",
  focus: "post-training",
};

const internship = {
  company: "Moonshot AI",
  team: "Kimi",
  role: "Reinforcement learning intern",
  date: "May to Oct 2026",
  model: "Kimi K3.1 Pro",
};

const blog = "https://nova.gal/blog/";
export const profile = {
  name: "MuelNova",
  legalName: "Miao Zhao",
  alias: "muir",
  kana: "ミュエル・ノヴァ",
  displayName: "Muel Nova",
  cvTagline: "retired CTF pwner",
  email: "muel@nova.gal",
  blogPublic: blog,
  twitter: "https://x.com/NovaNoir_",
  github: "https://github.com/MuelNova",
  blog,
  /** curl zm.md 拿到的纯文本简历路径（由 CF Worker 提供） */
  cvTxt: "/cv.txt",
  gpg: "6C4F 47DB A3A8 EB3B 5670 172A 6AC1 E2FC FE4A A441",
};

export const groups = {
  thu: "vul337",
  pku: "pkucclab",
  pkuDisplay: "CCLab",
  ctf: "天枢Dubhe",
};
export const researchGroups = `${groups.thu} @ THU · ${groups.pku} @ PKU`;
export const ctfRole = `${groups.ctf} · pwn (retired)`;
const workLine = `${work.role} at ${work.company}`;
export const heroRole = `${workLine} · ${work.focus}`;

export const kernelResearch = "At Tsinghua, I use Intel PT to find where two runs of the Windows kernel first take different paths.";
export const ctfEvent = "Real World CTF 2024";
const ctfRecord = `${groups.ctf} and PKUCC. ${ctfEvent}: 1st in the university division.`;
const internshipFocus = `${internship.model}: post-training and evaluation on cybersecurity tasks.`;
const education = [
  { year: "Sep 2025 to present", title: "M.S. in computer science", desc: "Peking University" },
  { year: "Sep 2021 to Jun 2025", title: "B.S. in cybersecurity", desc: "Beijing University of Posts and Telecommunications" },
];

export const about = {
  paragraphs: [
    `I'm ${profile.legalName}. I go by Nova, sometimes ${profile.alias}. I'm doing a master's in computer science at ${education[0].desc} and working on ${work.focus} at ${work.company}.`,
    `I spent four years at BUPT solving pwn challenges with ${groups.ctf}. I've retired from CTF, but I still spend a lot of time in GDB. My research with ${groups.thu} at Tsinghua and ${groups.pkuDisplay} at PKU is mostly about memory safety. Lately I've been comparing Windows kernel traces with Intel PT. Before joining ${work.company}, I was an RL intern at ${internship.company}, working on ${internship.model}'s post-training and evaluation for cybersecurity tasks.`,
    "I play FFXIV and Slay the Spire 2. At some point that turned into writing a raid simulator for one and a co-op chat mod for the other. I keep a bullet journal in Obsidian and tinker with my GlazeWM setup. I'm supposedly retired from watching anime, too. That one's going less well.",
  ],
  facts: [
    { k: "work", v: heroRole },
    { k: "research", v: researchGroups },
    { k: "education", v: "PKU CS (M.S. in progress) · BUPT Cybersecurity (B.S.)" },
    { k: "ctf", v: ctfRole },
  ],
};

const experience = [
  { year: "Present", title: `${work.role}, ${work.focus}`, desc: work.company },
  { year: internship.date, title: internship.role, desc: `${internship.team}, ${internship.company}` },
  { year: "Feb 2024 to present", title: "Research intern", desc: `${groups.thu}, Tsinghua University` },
];

export const milestones = [
  { ...experience[0], color: "yellow" },
  { ...experience[1], color: "pink" },
  { ...education[0], color: "cyan" },
  { ...education[1], color: "violet" },
] as const;

export const interests = [
  {
    icon: "✦",
    title: "Memory safety",
    desc: "When a mitigation stops a crash, I want to know what happened to the bug.",
    accent: "pink",
  },
  {
    icon: "⚡",
    title: "Kernel debugging",
    desc: kernelResearch,
    accent: "cyan",
  },
  {
    icon: "❀",
    title: "Reverse engineering",
    desc: "I worked on the part of AIDA that lets you jump between VS Code and IDA when comparing binaries.",
    accent: "violet",
  },
] as const;

export type Project = {
  name: string;
  desc: string;
  url: string;
  lang: string;
  tag: string;
  /** GitHub star 数（有就显示成 ★N，语义色：星光黄） */
  stars?: number;
};

type PublishedProject = Project & {
  cvDesc?: string;
  skyDesc?: string;
  cvOrder?: number;
};

/** 主项目：安全/工具主线 */
export const projects: PublishedProject[] = [
  {
    name: "PwNo",
    skyDesc: "Type hints for pwntools",
    desc: "Type hints for pwntools, so my editor can tell me what a call returns.",
    cvDesc: "Type hints for pwntools scripts.",
    url: "https://github.com/MuelNova/PwNo",
    lang: "Python",
    tag: "pwn · dx",
    stars: 13,
  },
  {
    name: "NoPwnDocker",
    skyDesc: "Ubuntu 16.04 through 24.04 in Docker",
    desc: "My Docker setups for pwn challenges on Ubuntu 16.04 through 24.04.",
    cvDesc: "Docker environments for Ubuntu 16.04 to 24.04.",
    url: "https://github.com/MuelNova/NoPwnDocker",
    lang: "Dockerfile",
    tag: "pwn · env",
    stars: 11,
  },
  {
    name: "Kernel-Exploit-Dojo",
    skyDesc: "CTF kernel notes and demos",
    desc: "My notes, demos and writeups from kernel CTF challenges.",
    cvDesc: "Kernel CTF notes, demos and writeups.",
    url: "https://github.com/MuelNova/Kernel-Exploit-Dojo",
    lang: "C",
    tag: "kernel · ctf",
  },
  {
    name: "glibc-all-in-one-gdb-debug",
    desc: "Loads glibc debug symbols when GDB attaches.",
    url: "https://github.com/MuelNova/glibc-all-in-one-gdb-debug",
    lang: "Python",
    tag: "gdb · elf",
  },
  {
    name: "NoKrnDocker",
    desc: "The Docker setup I use for kernel debugging.",
    cvDesc: "Docker environment for kernel debugging.",
    url: "https://github.com/MuelNova/NoKrnDocker",
    lang: "Shell",
    tag: "kernel · debug",
  },
  {
    name: "pastebin-worker",
    desc: "A pastebin I can use from the terminal. It runs on Cloudflare Workers.",
    cvDesc: "Pastebin and CLI for Cloudflare Workers.",
    url: "https://github.com/MuelNova/pastebin-worker",
    lang: "TypeScript",
    tag: "edge · cli",
  },
];

/** 副业小物件：兴趣面，字号小一档 */
export const sideProjects: PublishedProject[] = [
  {
    name: "sts2_typing",
    skyDesc: "Co-op chat mod for Slay the Spire 2",
    cvOrder: 1,
    desc: "Adds text chat to co-op runs in Slay the Spire 2.",
    cvDesc: "Text chat for Slay the Spire 2 co-op.",
    url: "https://github.com/MuelNova/sts2_typing",
    lang: "C#",
    tag: "game mod",
  },
  {
    name: "FRU-Sim",
    skyDesc: "FFXIV raid simulator",
    cvOrder: 2,
    desc: "Practice Final Fantasy XIV raid mechanics outside the game.",
    cvDesc: "Final Fantasy XIV raid simulator.",
    url: "https://github.com/MuelNova/FRU-Sim",
    lang: "GDScript",
    tag: "ffxiv",
  },
  {
    name: "rhinebar",
    skyDesc: "A taskbar for GlazeWM",
    cvOrder: 3,
    desc: "My GlazeWM taskbar, built with Zebar.",
    cvDesc: "GlazeWM taskbar built with Zebar.",
    url: "https://github.com/MuelNova/rhinebar",
    lang: "TypeScript",
    tag: "ricing",
  },
  {
    name: "Nova-Obsidian-Starter-Template",
    desc: "My bullet journal template for Obsidian.",
    url: "https://github.com/MuelNova/Nova-Obsidian-Starter-Template",
    lang: "JavaScript",
    tag: "notes",
  },
  {
    name: "beancount-gs",
    cvOrder: 5,
    desc: "A web interface and REST API for Beancount ledgers.",
    url: "https://github.com/MuelNova/beancount-gs",
    lang: "Go",
    tag: "finance",
  },
  {
    name: "ani",
    skyDesc: "Anime with synchronized danmaku",
    cvDesc: "Anime streaming with synchronized danmaku.",
    cvOrder: 4,
    desc: "Watch anime from several sources, including BitTorrent, with danmaku timed to the video.",
    url: "https://github.com/MuelNova/ani",
    lang: "Kotlin",
    tag: "anime",
  },
];

export const skills = [
  {
    group: "Languages",
    items: ["Python", "Go", "TypeScript", "C++", "Rust (learning)"],
  },
  { group: "PWN / RE", items: ["GDB", "pwntools", "angr", "glibc heap"] },
  { group: "Systems", items: ["Linux", "Arch", "Docker", "WSL kernels"] },
  { group: "Web", items: ["Astro", "Tailwind", "React", "Cloudflare Workers"] },
];

export const socials = [
  { label: "GitHub", handle: "@"+profile.github.split("/").at(-1), url: profile.github },
  { label: "Blog", handle: profile.blogPublic.replace(/^https?:\/\/|\/$/g, ""), url: profile.blog },
  { label: "Twitter", handle: "@"+profile.twitter.split("/").at(-1), url: profile.twitter },
  { label: "Email", handle: profile.email, url: "mailto:"+profile.email },
];

export const nav = [
  { id: "sky", label: "✦ Sky" },
  { id: "about", label: "About" },
  { id: "journey", label: "Experience" },
  { id: "projects", label: "Projects" },
  { id: "skills", label: "Skills" },
  { id: "cv", label: "CV" },
  { id: "contact", label: "Contact" },
];

/** 每个区块的片假名小注 + 标题（Section 的 kana/title） */
export const sectionTitles = {
  about: { kana: "アバウト", title: "About" },
  journey: { kana: "ケイレキ", title: "Work & studies" },
  publications: { kana: "ロンブン", title: "Publications" },
  projects: { kana: "プロジェクト", title: "Projects" },
  skills: { kana: "スキル", title: "Skills" },
  cv: { kana: "シーヴィー", title: "CV" },
  contact: { kana: "コンタクト", title: "Contact" },
} as const;

// The illustrated interlude has no guest record. Resolve the seven editable
// labels before inserting it, so their page.nav_labels indices stay stable.
export function navigation(labels?: readonly string[]) {
  return nav.flatMap(({ id, label }, i) => {
    const link = { id, label: labels?.[i] ?? label };
    return id === "journey" ? [link, { id: "publications", label: sectionTitles.publications.title }] : [link];
  });
}

/** Copy specific to the published CV. Shared profile facts live above. */
export const cv = {
  year: "2026",
  nameLine: `muel: ${work.role.toLowerCase()}, ${profile.cvTagline}, cat person`,
  experience,
  education,
  internshipNote: internshipFocus,
  ctfResult: ctfRecord,
  description: [
    `${workLine} (${work.focus}).`,
    `${internship.role} at ${internship.company}, ${internship.date}.`,
    internshipFocus,
    `Security research: ${groups.thu} (THU) and ${groups.pkuDisplay} (PKU).`,
    `${education[0].title}, ${education[0].desc} (in progress).`,
    `${education[1].title}, BUPT.`,
    ctfRecord,
  ],
  blogNote: "ネコのメモ帳",
};

/** #cv 终端的三条命令；输出直接用 public/cv.txt / cv.md 的真字节（?raw 内联），
    pdf 标签页渲染 302→200 的 HTTP 实录（与 worker/ 路由一一对应） */
export const cliCmds = [
  { id: "txt", cmd: "curl zm.md" },
  { id: "md", cmd: "curl zm.md/cv.md" },
  { id: "pdf", cmd: "curl -sIL zm.md/pdf" },
] as const;

/** 副业小节的标题（条目在 sideProjects） */
export const sideQuestsTitle = "SIDE QUESTS";

/** 零散的界面文案 */
export const chrome = {
  title: `${profile.name} | ${workLine}`,
  description: `${profile.name} (${profile.legalName}). ${workLine}, CS graduate student at ${education[0].desc} and ${profile.cvTagline}.`,
  /** 页脚像素字 */
  footerLine: "✦ MADE WITH MAGIC & HEART ✦",
  /** 跳到主内容的无障碍链接 */
  skipToContent: "Skip to main content",
};
