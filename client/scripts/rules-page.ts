import { readFileSync } from "node:fs";
import MarkdownIt from "markdown-it";
import type { Plugin } from "vite";

const source = new URL("../../docs/GAME_RULES.md", import.meta.url);
const pagePath = "/rules.html";

function renderRules(): string {
  const markdown = new MarkdownIt({ html: false });
  const defaultLink = markdown.renderer.rules.link_open;
  markdown.renderer.rules.link_open = (tokens, index, options, env, renderer) => {
    const token = tokens[index]!;
    if (token.attrGet("href") === "OPEN_QUESTIONS.md") {
      token.attrSet("href", "https://github.com/lin594/sise/blob/main/docs/OPEN_QUESTIONS.md");
    }
    return defaultLink ? defaultLink(tokens, index, options, env, renderer) : renderer.renderToken(tokens, index, options);
  };
  const rules = markdown.render(readFileSync(source, "utf8"));
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>完整玩法 · 四色牌</title>
<style>
  :root { color-scheme: light; background:#f5ecda; color:#493626; font-family:system-ui,-apple-system,"PingFang SC",sans-serif; }
  * { box-sizing:border-box; }
  body { margin:0; }
  main { max-width:72ch; margin:auto; padding:clamp(1rem,5vw,2.5rem); padding-bottom:4rem; line-height:1.75; }
  nav { display:flex; gap:.5rem 1.25rem; flex-wrap:wrap; }
  a { color:#8c3426; text-underline-offset:.2em; }
  a:focus-visible { outline:3px solid #116b64; outline-offset:.2em; }
  nav a { padding-block:.5rem; }
  h1 { font-size:clamp(2rem,8vw,3.5rem); line-height:1.15; }
  h2 { border-top:1px solid #c7a681; padding-top:1rem; margin-top:2rem; }
  h3 { margin-top:1.5rem; }
  li + li { margin-top:.25rem; }
  code { background:#eadac0; overflow-wrap:anywhere; }
  table { width:100%; border-collapse:collapse; }
  th,td { padding:.35rem; border:1px solid #b89a77; text-align:left; overflow-wrap:anywhere; }
  @media (max-width:400px) { ol,ul { padding-inline-start:1.4rem; } }
</style>
</head>
<body><main>
<nav aria-label="页面导航"><a href="/">← 四色牌大厅</a><a href="/culture.html">认识四色牌</a></nav>
${rules}
</main></body></html>`;
}

export function rulesPage(): Plugin {
  let building = false;
  return {
    name: "sise-rules-page",
    configResolved(config) { building = config.command === "build"; },
    buildStart() {
      if (!building) return;
      this.addWatchFile(source.pathname);
      this.emitFile({ type: "asset", fileName: pagePath.slice(1), source: renderRules() });
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (request.url?.split("?")[0] !== pagePath) return next();
        response.setHeader("Content-Type", "text/html; charset=utf-8");
        response.end(renderRules());
      });
    },
  };
}
