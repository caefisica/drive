import MarkdownIt from "markdown-it";
import type { CloudEnv } from "void";
import { createHighlighterCore, type HighlighterCore, type LanguageInput } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";

import type { FileKind } from "#src/file-kind";
import { fetchFileMedia } from "#src/integrations/google-drive";

// A page renders a preview inside the request, so a larger file is offered only as a download.
export const PREVIEW_MAX_BYTES = 1_000_000;

// Each grammar loads on first use. The JavaScript regex engine avoids shipping Oniguruma's WASM.
const LANGUAGES: Record<string, { name: string; load: () => LanguageInput }> = {};
function language(name: string, load: () => LanguageInput, ...extensions: string[]) {
  for (const ext of extensions) LANGUAGES[ext] = { name, load };
}
language("typescript", () => import("shiki/langs/typescript.mjs"), "ts");
language("tsx", () => import("shiki/langs/tsx.mjs"), "tsx");
language("javascript", () => import("shiki/langs/javascript.mjs"), "js");
language("jsx", () => import("shiki/langs/jsx.mjs"), "jsx");
language("python", () => import("shiki/langs/python.mjs"), "py");
language("ruby", () => import("shiki/langs/ruby.mjs"), "rb");
language("go", () => import("shiki/langs/go.mjs"), "go");
language("rust", () => import("shiki/langs/rust.mjs"), "rs");
language("cpp", () => import("shiki/langs/cpp.mjs"), "cpp");
language("c", () => import("shiki/langs/c.mjs"), "c");
language("csharp", () => import("shiki/langs/csharp.mjs"), "cs");
language("java", () => import("shiki/langs/java.mjs"), "java");
language("php", () => import("shiki/langs/php.mjs"), "php");
language("swift", () => import("shiki/langs/swift.mjs"), "swift");
language("kotlin", () => import("shiki/langs/kotlin.mjs"), "kt");
language("bash", () => import("shiki/langs/bash.mjs"), "sh", "bash", "zsh");
language("fish", () => import("shiki/langs/fish.mjs"), "fish");
language("json", () => import("shiki/langs/json.mjs"), "json");
language("yaml", () => import("shiki/langs/yaml.mjs"), "yaml", "yml");
language("toml", () => import("shiki/langs/toml.mjs"), "toml");
language("xml", () => import("shiki/langs/xml.mjs"), "xml");
language("html", () => import("shiki/langs/html.mjs"), "html");
language("css", () => import("shiki/langs/css.mjs"), "css");
language("scss", () => import("shiki/langs/scss.mjs"), "scss");
language("sql", () => import("shiki/langs/sql.mjs"), "sql");
language("dockerfile", () => import("shiki/langs/dockerfile.mjs"), "dockerfile");
language("makefile", () => import("shiki/langs/makefile.mjs"), "makefile");

const THEME = "github-dark";
let highlighter: Promise<HighlighterCore> | undefined;

async function highlight(code: string, filename: string): Promise<string> {
  highlighter ??= createHighlighterCore({
    themes: [import("shiki/themes/github-dark.mjs")],
    engine: createJavaScriptRegexEngine(),
  });
  const shiki = await highlighter;
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  const lang = LANGUAGES[ext];

  if (lang && !shiki.getLoadedLanguages().includes(lang.name)) {
    await shiki.loadLanguage(lang.load());
  }

  return shiki.codeToHtml(code, { lang: lang?.name ?? "text", theme: THEME });
}

const markdown = new MarkdownIt({ html: false, linkify: true, typographer: true });

// The HTML a file page shows for a code or Markdown file, or null when it shows none.
export async function renderPreview(
  driveIdx: number,
  file: { id: string; name: string; size?: number; kind: FileKind },
  env: CloudEnv["Bindings"],
): Promise<string | null> {
  if (file.kind !== "code" && file.kind !== "markdown") return null;
  if ((file.size ?? 0) > PREVIEW_MAX_BYTES) return null;

  const res = await fetchFileMedia(driveIdx, file.id, env);
  if (!res.ok) return null;

  const text = await res.text();
  return file.kind === "markdown" ? markdown.render(text) : highlight(text, file.name);
}
