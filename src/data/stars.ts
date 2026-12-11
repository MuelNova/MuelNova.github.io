/**
 * stars.ts —— 星空层的数据。
 * 每颗星 = 夜空里的一个「你」：大小、颜色、展开后的内容。
 * Contact等已有唯一定义的数据直接引用 content.ts（单源，别复制）；
 * 其余与 content.ts 同源改写；想调整夜空只改这里。
 * 注意：x/y/mx/my 会被 skyLayout.randomLayout 当场覆盖（每访星象，每次刷新换位置），
 * 这里保留的坐标仅作内容锚点与生成兜底参考；想加星直接往数组里加，位置不用管。
 */

import { ctfRole, groups, heroRole, profile, projects, sideProjects, skills, socials, work } from "./content.ts";

export type StarContent =
  | { kind: "text"; title: string; body: string; foot?: string }
  | {
      kind: "list";
      title: string;
      items: { name: string; desc: string; url: string }[];
    }
  | {
      kind: "links";
      title: string;
      links: { label: string; handle: string; url: string }[];
    };

export type Star = {
  id: string;
  /** 片假名/符号小注 */
  kicker: string;
  /** 星星 hover 提示 & aria-label */
  label: string;
  x: number; // 0-100，横向百分比（桌面）
  y: number; // 0-100，纵向百分比（桌面）
  /** 移动端坐标（窄屏星星收拢避开中央标题），缺省用 x/y */
  mx?: number;
  my?: number;
  size: number; // 星体 px
  color: "pink" | "cyan" | "violet" | "yellow";
  /** 初始就亮着、不需探索的（who am I） */
  featured?: boolean;
  /** 星座分组，同组星之间连线 */
  constellation?: string;
  drift: number; // 漂浮相位（错开动画）
  content: StarContent;
};

export const heroStar = {
  kana: profile.kana,
  name: profile.displayName,
  role: heroRole,
  line: `Designed by Kimi K3 · Built by ${profile.displayName}`,
  hint: "✦ Explore the stars, or scroll down",
};

function skyProjects(entries: typeof projects) {
  return entries.flatMap(project => project.skyDesc ? [{
    name: project.name + (project.stars == null ? "" : ` ★${project.stars}`),
    desc: project.skyDesc,
    url: project.url,
  }] : []);
}

export const stars: Star[] = [
  // —— 初始亮星：who am I ——
  {
    id: "identity",
    kicker: "IDENTITY",
    label: "Who I am",
    x: 22,
    y: 30,
    size: 34,
    color: "pink",
    featured: true,
    constellation: "core",
    drift: 0,
    mx: 20,
    my: 24,
    content: {
      kind: "text",
      title: `${profile.legalName} · ${profile.alias}`,
      body: `${groups.thu} @ THU \n${groups.pku} @ PKU \n${work.role} @ ${work.company}\n`,
      foot: "location: Isekai",
    },
  },
  {
    id: "research",
    kicker: "RESEARCH",
    label: "Research",
    x: 46,
    y: 18,
    size: 26,
    color: "cyan",
    featured: true,
    constellation: "core",
    drift: 1.2,
    content: {
      kind: "text",
      title: "Memory Safety & Kernel",
      body: "Still figuring it out; no papers yet.",
    },
  },
  {
    id: "ctf",
    kicker: "CTF",
    label: "CTF experience",
    x: 68,
    y: 32,
    size: 24,
    color: "violet",
    featured: true,
    constellation: "core",
    drift: 2.1,
    mx: 80,
    my: 34,
    content: {
      kind: "text",
      title: ctfRole,
      body: "Spent my undergraduate years at BUPT playing PWN.",
    },
  },

  // —— 探索星：项目 ——
  {
    id: "projects",
    kicker: "PROJECTS",
    label: "Featured projects",
    x: 30,
    y: 58,
    size: 22,
    color: "yellow",
    constellation: "build",
    drift: 0.6,
    mx: 18,
    my: 52,
    content: {
      kind: "list",
      title: "Main Quests",
      items: skyProjects(projects),
    },
  },
  {
    id: "sidequests",
    kicker: "SIDEQUESTS",
    label: "Side projects",
    x: 56,
    y: 66,
    size: 20,
    color: "pink",
    constellation: "build",
    drift: 1.8,
    mx: 55,
    my: 62,
    content: {
      kind: "list",
      title: "Side Quests",
      items: skyProjects(sideProjects),
    },
  },

  // —— 探索星：Skills / 联系 ——
  {
    id: "skills",
    kicker: "SKILLS",
    label: "Skills",
    x: 74,
    y: 52,
    size: 21,
    color: "cyan",
    constellation: "link",
    drift: 2.8,
    mx: 84,
    my: 56,
    content: {
      kind: "text",
      title: "Stack",
      body: [skills[0].items.slice(0, 4).join(" · ") + " ", skills[1].items.join(" · "), [...skills[2].items.slice(0, 3), skills[3].items.at(-1)].join(" · ")].join("\n"),
    },
  },
  {
    id: "contact",
    kicker: "CONTACT",
    label: "Contact",
    x: 84,
    y: 74,
    size: 23,
    color: "yellow",
    constellation: "link",
    drift: 3.4,
    content: {
      kind: "links",
      title: "Find me",
      // 直接复用 content.ts 的 socials（GitHub/Blog/Twitter/Email），不再自备一份
      links: socials,
    },
  },
  {
    id: "cv",
    kicker: "CV",
    label: "CV / Résumé",
    x: 12,
    y: 72,
    size: 19,
    color: "violet",
    constellation: "link",
    drift: 4.0,
    mx: 24,
    my: 80,
    content: {
      kind: "text",
      title: "$ curl zm.md",
      body: "Read my CV in your terminal.",
      foot: "curl zm.md/cv.md · curl -L zm.md/pdf",
    },
  },
];

/** 星座连线（同组按数组顺序相连，带出组名用于着色/联动高亮） */
export function constellationLines(all: Star[]) {
  const groups: Record<string, Star[]> = {};
  all.forEach((s) => {
    if (!s.constellation) return;
    (groups[s.constellation] ||= []).push(s);
  });
  const lines: {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    key: string;
    group: string;
  }[] = [];
  Object.entries(groups).forEach(([name, g]) => {
    for (let i = 0; i + 1 < g.length; i++) {
      lines.push({
        x1: g[i].x,
        y1: g[i].y,
        x2: g[i + 1].x,
        y2: g[i + 1].y,
        key: `${g[i].id}-${g[i + 1].id}`,
        group: name,
      });
    }
  });
  return lines;
}
