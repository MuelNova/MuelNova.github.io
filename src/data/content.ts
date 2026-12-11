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
  date: "May–Oct 2026",
  result: "rebuilt the pipeline that generated roughly 10,000 CTF tasks",
};

export const profile = {
  name: "MuelNova",
  legalName: "Miao Zhao",
  alias: "muir",
  kana: "ミュエル・ノヴァ",
  displayName: "Muel Nova",
  cvTagline: "retired CTF pwner",
  motto: "Hacking 4 fun!",
  email: "muel@nova.gal",
  blogPublic: "https://nova.gal/blog/",
  twitter: "https://x.com/NovaNoir_",
  github: "https://github.com/MuelNova",
  blog: "https://zm.md/", // not showing to public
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
export const ctfRole = `Former pwner for ${groups.ctf}`;
const workLine = `${work.role} at ${work.company}`;
export const heroRole = `${workLine} · ${work.focus}`;

export const kernelResearch = "At Tsinghua, I use Intel PT to compare Windows kernel traces.";
const ctfResult = "First in the university division at Real World CTF in 2024.";
const education = [
  { year: "Sep 2025–present", title: "M.S. in computer science", desc: "Peking University" },
  { year: "Sep 2021–Jun 2025", title: "B.S. in cybersecurity", desc: "Beijing University of Posts and Telecommunications" },
];
const endpointResearch = {
  year: "May–Jul 2025", title: "Endpoint detection benchmarking", desc: "PKU Changsha Institute",
};

export const about = {
  paragraphs: [
    `I'm Nova (${profile.legalName}). I work on ${work.focus} at ${work.company} while doing a master's in computer science at Peking University. ${kernelResearch}`,
    `I spent four years solving pwn challenges with ${groups.ctf}, my CTF team at BUPT. Later, as a ${internship.role.toLowerCase()} on the ${internship.team} team at ${internship.company}, I ${internship.result}.`,
    "I wrote a chat mod for co-op runs of Slay the Spire 2 and a raid simulator for FFXIV. I've also made a GlazeWM taskbar and an Obsidian template for bullet journaling. I still watch too much anime for a supposedly retired fan.",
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
  endpointResearch,
  { year: "Feb 2024–present", title: "Research intern", desc: `${groups.thu}, Tsinghua University` },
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
    desc: "I'm interested in which bugs a mitigation catches and which ones slip through.",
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
    desc: "I worked on AIDA's navigation between VS Code and IDA for comparing binaries.",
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
    skyDesc: "A pwntools extension with type hints",
    desc: "A pwntools extension with type hints for pwn scripts.",
    url: "https://github.com/MuelNova/PwNo",
    lang: "Python",
    tag: "pwn · dx",
    stars: 13,
  },
  {
    name: "NoPwnDocker",
    skyDesc: "Pwn environments for Ubuntu 16.04–24.04",
    desc: "Docker setups for pwn on Ubuntu 16.04 through 24.04.",
    url: "https://github.com/MuelNova/NoPwnDocker",
    lang: "Dockerfile",
    tag: "pwn · env",
    stars: 11,
  },
  {
    name: "Kernel-Exploit-Dojo",
    skyDesc: "CTF kernel notes and demos",
    desc: "Notes, demos and writeups for kernel CTF challenges.",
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
    desc: "A Docker environment for kernel debugging.",
    url: "https://github.com/MuelNova/NoKrnDocker",
    lang: "Shell",
    tag: "kernel · debug",
  },
  {
    name: "pastebin-worker",
    desc: "A pastebin on Cloudflare Workers, with a CLI.",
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
    desc: "Adds text chat to co-op games of Slay the Spire 2.",
    url: "https://github.com/MuelNova/sts2_typing",
    lang: "C#",
    tag: "game mod",
  },
  {
    name: "FRU-Sim",
    skyDesc: "FFXIV raid simulator",
    cvOrder: 2,
    desc: "A raid simulator for Final Fantasy XIV.",
    url: "https://github.com/MuelNova/FRU-Sim",
    lang: "GDScript",
    tag: "ffxiv",
  },
  {
    name: "rhinebar",
    skyDesc: "A taskbar for GlazeWM",
    cvOrder: 3,
    desc: "A Zebar taskbar for GlazeWM.",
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
    desc: "A REST API and web interface for Beancount.",
    url: "https://github.com/MuelNova/beancount-gs",
    lang: "Go",
    tag: "finance",
  },
  {
    name: "ani",
    skyDesc: "An anime streaming hub with danmaku",
    cvDesc: "Anime streaming with synchronized danmaku comments.",
    cvOrder: 4,
    desc: "Streams anime from multiple sources, including BitTorrent, with synchronized danmaku comments.",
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
  { id: "journey", label: "Journey" },
  { id: "projects", label: "Projects" },
  { id: "skills", label: "Skills" },
  { id: "cv", label: "CV" },
  { id: "contact", label: "Contact" },
];

/** 每个区块的片假名小注 + 标题（Section 的 kana/title） */
export const sectionTitles = {
  about: { kana: "アバウト", title: "About" },
  journey: { kana: "タビジ", title: "Journey & Interests" },
  projects: { kana: "プロジェクト", title: "Projects" },
  skills: { kana: "スキル", title: "Skills" },
  cv: { kana: "シーヴィー", title: "cv" },
  contact: { kana: "コンタクト", title: "Contact" },
} as const;

/** Copy specific to the published CV. Shared profile facts live above. */
export const cv = {
  year: "2026",
  nameLine: `muel — ${work.role.toLowerCase()}, ${profile.cvTagline}, cat person`,
  experience,
  education,
  internshipNote: `At ${internship.company}, I ${internship.result}.`,
  ctfResult,
  description: [
    `${workLine}, working on ${work.focus}.`,
    `As a ${internship.role.toLowerCase()} on the ${internship.team} team at ${internship.company} (${internship.date}), I ${internship.result}.`,
    `At ${endpointResearch.desc}, I measured endpoint detection overhead at five workload levels and seven CPU limits.`,
    `Security research with ${groups.thu} (THU) and ${groups.pkuDisplay} (PKU).`,
    `${education[0].title} in progress at ${education[0].desc}. ${education[1].title} from BUPT.`,
    `CTF with ${groups.ctf} and PKUCC. ${ctfResult}`,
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
  title: `${profile.name} — ${workLine}`,
  description: `${profile.name} (${profile.legalName}) works on ${work.focus} at ${work.company}. Projects and notes on security research, CTF and the occasional game mod.`,
  /** 页脚像素字 */
  footerLine: "✦ MADE WITH MAGIC & HEART ✦",
  /** 跳到主内容的无障碍链接 */
  skipToContent: "Skip to main content",
};
