/**
 * content.ts —— 全站内容的唯一数据源。
 * 想改文案、加项目、换链接？只动这一个文件，组件不用碰。
 */

export const profile = {
  name: "MuelNova",
  legalName: "Miao Zhao",
  alias: "muir",
  kana: "ミュエル・ノヴァ",
  displayName: "Muel Nova",
  role: "Security Researcher",
  heroTagline: "Anime Enthusiast (Retired)",
  cvTagline: "Retired Pwner",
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

/** These fields supply the work fact, timeline, identity star and all CV formats. */
export const work = {
  company: "Moonshot AI",
  companyZh: "月之暗面",
  team: "Kimi",
  role: "Security Intern",
  shortRole: "Intern",
};

export const groups = {
  thu: "vul337",
  pku: "pkucclab",
  pkuDisplay: "CCLab",
  ctf: "天枢Dubhe",
};
export const researchGroups = `${groups.thu} @ THU · ${groups.pku} @ PKU`;
export const ctfRole = `${groups.ctf} — PWNer (retired)`;
export const heroRole = `${profile.role} · ${profile.heroTagline}`;

export const about = {
  paragraphs: [
    `I'm Nova (${profile.legalName}), a graduate student at Peking University's School of Computer Science, and a security researcher working across ${groups.thu} @ THU and ${groups.pkuDisplay} @ PKU. My day job is memory-safety research: where mitigations hold, where they don't, and what the exploit chain in between looks like.`,
    `I came up through CTF — four years at BUPT as a PWNer of ${groups.ctf}, now retired from competition but not from the craft. Most of what I ship is tooling: pwntools extensions, debug-symbol loaders, kernel-exploit dojos. If it makes the next exploit faster to write, I'm interested.`,
    "Outside the debugger: desktop ricing (GlazeWM/zebar), an Obsidian bullet-journal template, an FFXIV raid sim, a co-op chat mod for Slay the Spire 2, and a beancount bookkeeping service. I watch a probably-unhealthy amount of anime.",
  ],
  facts: [
    { k: "work", v: `${work.company} (${work.shortRole})` },
    { k: "research", v: researchGroups },
    { k: "education", v: "PKU CS (M.S.) · BUPT Cybersecurity (B.S.)" },
    { k: "ctf", v: ctfRole },
  ],
};

export const milestones = [
  {
    year: "now",
    title: work.role,
    desc: work.company,
    color: "yellow",
  },
  {
    year: "now",
    title: "Security research",
    desc: researchGroups,
    color: "pink",
  },
  {
    year: "2025",
    title: "PKU CS, M.S.",
    desc: "Graduate school, School of Computer Science",
    color: "cyan",
  },
  {
    year: "2021–25",
    title: "BUPT · CTF PWNer",
    desc: `Cybersecurity B.S. · ${groups.ctf} — 强网拟态, 西湖论剑, HGAME…`,
    color: "violet",
  },
] as const;

export const interests = [
  {
    icon: "✦",
    title: "Memory Safety",
    desc: "Mitigations, exploit primitives, and the arms race between them.",
    cvDesc: "缓解机制与利用原语的攻防军备赛",
    accent: "pink",
  },
  {
    icon: "⚡",
    title: "Kernel & Offense",
    desc: "From bug to shell: kernel pwn, userland pwn, everything pwntools.",
    cvDesc: "从漏洞到 shell：userland / kernel pwn",
    accent: "cyan",
  },
  {
    icon: "❀",
    title: "Hacker DX",
    desc: "Tooling and workflows that make the next exploit faster to write.",
    cvDesc: "让下一个 exploit 写得更快的工具链",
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
  terminalDesc?: string;
  skyDesc?: string;
  cvOrder?: number;
};

/** 主项目：安全/工具主线 */
export const projects: PublishedProject[] = [
  {
    name: "PwNo",
    skyDesc: "A ready-to-use pwntools extension",
    cvDesc: "pwntools 扩展，开箱即用，完整类型注解",
    desc: "Pwntools extension with no extra effort — type-annotated pwn scripting.",
    url: "https://github.com/MuelNova/PwNo",
    lang: "Python",
    tag: "pwn · dx",
    stars: 13,
  },
  {
    name: "NoPwnDocker",
    skyDesc: "Pwn environments for Ubuntu 16.04–24.04",
    cvDesc: "一键 pwn 环境（Ubuntu 16.04 → 24.04）",
    desc: "Pwn environments from Ubuntu 16.04 to 24.04. Stop wasting time on setup.",
    url: "https://github.com/MuelNova/NoPwnDocker",
    lang: "Dockerfile",
    tag: "pwn · env",
    stars: 11,
  },
  {
    name: "Kernel-Exploit-Dojo",
    skyDesc: "CTF kernel notes and demos",
    cvDesc: "CTF kernel 利用：笔记 / PoC / writeup",
    desc: "CTF kernel exploitation: notes, PoCs, exploits, writeups.",
    url: "https://github.com/MuelNova/Kernel-Exploit-Dojo",
    lang: "C",
    tag: "kernel · ctf",
  },
  {
    name: "glibc-all-in-one-gdb-debug",
    terminalDesc: "自动为 gdb attach 进程加载调试符号",
    cvDesc: "自动为 gdb attach 的进程加载调试符号",
    desc: "Auto-load debug symbols for attached GDB processes.",
    url: "https://github.com/MuelNova/glibc-all-in-one-gdb-debug",
    lang: "Python",
    tag: "gdb · elf",
  },
  {
    name: "NoKrnDocker",
    cvDesc: "kernel 调试 docker",
    desc: "Docker for kernel debugging.",
    url: "https://github.com/MuelNova/NoKrnDocker",
    lang: "Shell",
    tag: "kernel · debug",
  },
  {
    name: "pastebin-worker",
    cvDesc: "Cloudflare Workers 上的 pastebin + CLI",
    desc: "Pastebin on Cloudflare Workers, with a friendly CLI.",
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
    cvDesc: "杀戮尖塔2 联机聊天 mod (C#)",
    cvOrder: 1,
    desc: "Real-time co-op chat mod for Slay the Spire 2.",
    url: "https://github.com/MuelNova/sts2_typing",
    lang: "C#",
    tag: "game mod",
  },
  {
    name: "FRU-Sim",
    skyDesc: "FFXIV raid simulator",
    cvDesc: "FFXIV 副本模拟器 (GDScript)",
    cvOrder: 2,
    desc: "Yet another FFXIV raid sim.",
    url: "https://github.com/MuelNova/FRU-Sim",
    lang: "GDScript",
    tag: "ffxiv",
  },
  {
    name: "rhinebar",
    skyDesc: "Taskbar for zebar and GlazeWM",
    cvDesc: "zebar / GlazeWM 任务栏 (ricing)",
    cvOrder: 3,
    desc: "A taskbar for zebar / GlazeWM.",
    url: "https://github.com/MuelNova/rhinebar",
    lang: "TypeScript",
    tag: "ricing",
  },
  {
    name: "Nova-Obsidian-Starter-Template",
    desc: "My Obsidian bullet-journal template.",
    url: "https://github.com/MuelNova/Nova-Obsidian-Starter-Template",
    lang: "JavaScript",
    tag: "notes",
  },
  {
    name: "beancount-gs",
    cvDesc: "beancount 记账 API + 前端 (Go)",
    cvOrder: 5,
    desc: "RESTful API + frontend for beancount bookkeeping.",
    url: "https://github.com/MuelNova/beancount-gs",
    lang: "Go",
    tag: "finance",
  },
  {
    name: "ani",
    skyDesc: "An anime streaming hub with danmaku",
    cvDesc: "一站式弹幕追番平台 (Kotlin)",
    cvOrder: 4,
    desc: "One-stop bangumi streaming: BT, aggregation, danmaku sync.",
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
  nameLine: `muel — ${profile.role.toLowerCase()}, ${profile.cvTagline.toLowerCase()}, cat person`,
  research: `THU@${groups.thu} & PKU@${groups.pku}`,
  academic: "北京大学计算机学院 硕士在读（BUPT 网络空间安全 本科）",
  competitions: "强网拟态 / 西湖论剑 / HGAME",
  focus: "方向：内存安全、kernel pwn、调试与工具链",
  education: [
    { date: "2025 →", title: "北京大学计算机学院 硕士" },
    { date: "2021–2025", title: `北京邮电大学 网络空间安全 本科 · CTF / PWN（${groups.ctf}）` },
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
  title: `${profile.name} — ${profile.role} · ${profile.cvTagline}`,
  description: `${profile.name} (${profile.alias} / ${profile.legalName}) — ${profile.role.toLowerCase()} at ${cv.research}, retired CTF pwner. ${profile.motto}`,
  /** 页脚像素字 */
  footerLine: "✦ MADE WITH MAGIC & HEART ✦",
  /** 跳到主内容的无障碍链接 */
  skipToContent: "Skip to main content",
};
