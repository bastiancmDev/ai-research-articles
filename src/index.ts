import { mkdir, readFile, writeFile, appendFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";

type Config = {
  language: "es";
  articlesPerRun: number;
  lookbackDays: number;
  topics: string[];
};

type Paper = {
  id: string;
  title: string;
  summary: string;
  authors: string;
  source: "arXiv" | "PubMed";
  sourceUrl: string;
  publishedAt: string;
  matchedTopic: string;
};

type Review = {
  recommendation: "publishable-draft" | "needs-review" | "discard";
  accuracyScore: number;
  clarityScore: number;
  relevanceScore: number;
  unsupportedClaims: string[];
  warnings: string[];
  summary: string;
};

const root = resolve(import.meta.dirname, "..");
const paths = {
  config: join(root, "config", "topics.json"),
  papers: join(root, "data", "papers"),
  processed: join(root, "data", "processed.json"),
  articles: join(root, "articles"),
  drafts: join(root, "drafts"),
  logs: join(root, "logs", "service.log"),
};

const userAgent = "ai-research-articles-local/0.1 (personal research tool)";
const execFileAsync = promisify(execFile);

async function main(): Promise<void> {
  await Promise.all(Object.values(paths).map(async (path) => {
    if (path.endsWith(".json") || path.endsWith(".log")) {
      await mkdir(join(path, ".."), { recursive: true });
    } else {
      await mkdir(path, { recursive: true });
    }
  }));

  const config = JSON.parse(await readFile(paths.config, "utf8")) as Config;
  const articlesPerRun = Number(process.env.RESEARCH_MAX_ARTICLES ?? config.articlesPerRun);
  const processed = await loadProcessed();
  await log(`Starting run: max ${articlesPerRun} articles, ${config.topics.length} topics`);

  const papers = await collectPapers(config);
  const candidates = papers
    .filter((paper) => !processed.includes(paper.id))
    .sort((a, b) => scorePaper(b, config) - scorePaper(a, config))
    .slice(0, articlesPerRun);

  if (candidates.length === 0) {
    console.log("No hay papers nuevos que procesar.");
    return;
  }

  if (process.env.RESEARCH_DRY_RUN === "1") {
    console.log("Modo simulación: no se invocará OpenCode ni se escribirán artículos.");
    for (const paper of candidates) console.log(`- ${paper.source}: ${paper.title} [${paper.matchedTopic}]`);
    return;
  }

  console.log(`Se procesarán ${candidates.length} papers. Los artículos quedarán como borradores.`);
  let failed = false;
  for (const [index, paper] of candidates.entries()) {
    const startPercent = Math.round((index / candidates.length) * 100);
    console.log(`[${index + 1}/${candidates.length} | ${startPercent}%] ${paper.title}`);
    try {
      await processPaper(paper, config, index, candidates.length);
      processed.push(paper.id);
      await saveProcessed(processed);
      console.log(`  Progreso global: ${Math.round(((index + 1) / candidates.length) * 100)}%`);
    } catch (error) {
      failed = true;
      await log(`Failed ${paper.id}: ${error instanceof Error ? error.stack : String(error)}`);
      console.error(`  Error: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (!failed && process.env.AUTO_PUSH !== "0") await publishChanges();
}

async function collectPapers(config: Config): Promise<Paper[]> {
  const results: Paper[] = [];
  for (const topic of config.topics) {
    try {
      results.push(...await searchArxiv(topic, config.lookbackDays));
    } catch (error) {
      await log(`arXiv failed for ${topic}: ${String(error)}`);
    }
    try {
      results.push(...await searchPubmed(topic, config.lookbackDays));
    } catch (error) {
      await log(`PubMed failed for ${topic}: ${String(error)}`);
    }
  }

  const unique = new Map<string, Paper>();
  for (const paper of results) {
    if (!isRelevant(paper)) continue;
    const key = normalize(paper.title);
    if (!unique.has(key)) unique.set(key, paper);
  }
  return [...unique.values()];
}

async function searchArxiv(topic: string, lookbackDays: number): Promise<Paper[]> {
  const url = `https://export.arxiv.org/api/query?search_query=all:%22${encodeURIComponent(topic)}%22&start=0&max_results=5&sortBy=submittedDate&sortOrder=descending`;
  const xml = await fetchText(url);
  const cutoff = Date.now() - lookbackDays * 24 * 60 * 60 * 1000;
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].flatMap((match) => {
    const entry = match[1];
    const published = textTag(entry, "published");
    if (!published || Date.parse(published) < cutoff) return [];
    const id = textTag(entry, "id");
    if (!id) return [];
    return [{
      id: `arxiv:${id.split("/abs/").pop() ?? id}`,
      title: clean(textTag(entry, "title")),
      summary: clean(textTag(entry, "summary")),
      authors: [...entry.matchAll(/<author>[\s\S]*?<name>([\s\S]*?)<\/name>[\s\S]*?<\/author>/g)].map((item) => clean(item[1])).join(", "),
      source: "arXiv" as const,
      sourceUrl: id,
      publishedAt: published.slice(0, 10),
      matchedTopic: topic,
    }];
  });
}

async function searchPubmed(topic: string, lookbackDays: number): Promise<Paper[]> {
  const start = new Date(Date.now() - lookbackDays * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const end = new Date().toISOString().slice(0, 10);
  const searchUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&term=${encodeURIComponent(`"${topic}"`)}&datetype=pdat&mindate=${start}&maxdate=${end}&retmax=5&retmode=json`;
  await sleep(400);
  const search = await fetchJson<{ esearchresult?: { idlist?: string[] } }>(searchUrl);
  const ids = search.esearchresult?.idlist ?? [];
  if (!ids.length) return [];
  const summaryUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&id=${ids.join(",")}&retmode=json`;
  await sleep(400);
  const summary = await fetchJson<{ result?: Record<string, { title?: string; pubdate?: string; articleids?: Array<{ idtype: string; value: string }> }> }>(summaryUrl);
  await sleep(400);
  const abstractXml = await fetchText(`https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed&id=${ids.join(",")}&retmode=xml`);
  return ids.flatMap((id) => {
    const item = summary.result?.[id];
    if (!item?.title) return [];
    const doi = item.articleids?.find((articleId) => articleId.idtype === "doi")?.value;
    const articleXml = abstractXml.match(new RegExp(`<PMID[^>]*>${id}<\\/PMID>[\\s\\S]*?<\\/PubmedArticle>`))?.[0] ?? "";
    const abstract = [...articleXml.matchAll(new RegExp("<AbstractText(?:[^>]*)>([\\\\s\\\\S]*?)</AbstractText>", "g"))]
      .map((match) => clean(match[1]))
      .join(" ");
    return [{
      id: `pubmed:${id}`,
      title: clean(item.title),
      summary: abstract || "Resumen no disponible en la respuesta de PubMed; consultar la fuente original durante la redacción.",
      authors: "",
      source: "PubMed" as const,
      sourceUrl: doi ? `https://doi.org/${doi}` : `https://pubmed.ncbi.nlm.nih.gov/${id}/`,
      publishedAt: item.pubdate ?? start,
      matchedTopic: topic,
    }];
  });
}

async function processPaper(paper: Paper, config: Config, index: number, total: number): Promise<void> {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const slug = slugify(paper.title).slice(0, 70) || paper.id.replace(/:/g, "-");
  const dossierPath = join(paths.papers, `${slug}-${stamp}.md`);
  const dossier = `# Research dossier\n\n- ID: ${paper.id}\n- Source: ${paper.source}\n- URL: ${paper.sourceUrl}\n- Published: ${paper.publishedAt}\n- Matched topic: ${paper.matchedTopic}\n- Research score: ${scorePaper(paper, config)}\n- Authors: ${paper.authors || "Not available in collector response"}\n\n## Original title\n\n${paper.title}\n\n## Abstract or source summary\n\n${paper.summary}\n\n## Instructions\n\nInput may be in any language. The final article must be written only in Spanish. Use only the facts present in this dossier.\n`;
  await writeFile(dossierPath, dossier, "utf8");

  const articleOutput = await runOpenCode("article-writer", [dossierPath], `Write a concise Spanish article from the attached research dossier. Use only the dossier facts. This is draft ${paper.id}.`, `redacción ${index + 1}/${total}`);
  const article = extract(articleOutput, "ARTICLE_START", "ARTICLE_END");
  if (!article) throw new Error("OpenCode did not return ARTICLE_START/ARTICLE_END");
  const articlePath = join(paths.articles, `${slug}.md`);
  await writeFile(articlePath, article.trim() + "\n", "utf8");

  const reviewOutput = await runOpenCode("article-fact-checker", [dossierPath, articlePath], "Fact-check the attached draft against the research dossier. Return only the requested JSON review.", `verificación ${index + 1}/${total}`);
  const reviewText = extract(reviewOutput, "REVIEW_START", "REVIEW_END");
  const review = parseReview(reviewText);
  const reviewPath = join(paths.drafts, `${slug}.review.md`);
  await writeFile(reviewPath, `# Review: ${paper.title}\n\n- Recommendation: ${review.recommendation}\n- Accuracy: ${review.accuracyScore}/100\n- Clarity: ${review.clarityScore}/100\n- Relevance: ${review.relevanceScore}/100\n\n## Summary\n\n${review.summary}\n\n## Unsupported claims\n\n${list(review.unsupportedClaims)}\n\n## Warnings\n\n${list(review.warnings)}\n`, "utf8");
  console.log(`  Artículo: ${articlePath}`);
  console.log(`  Revisión: ${reviewPath}`);
}

async function runOpenCode(agent: string, files: string[], prompt: string, stage: string): Promise<string> {
  const windowsBinary = process.env.APPDATA ? join(process.env.APPDATA, "npm", "node_modules", "opencode-ai", "bin", "opencode.exe") : "";
  const executable = process.env.OPENCODE_BIN ?? (process.platform === "win32" && existsSync(windowsBinary) ? windowsBinary : process.platform === "win32" ? "opencode.cmd" : "opencode");
  const model = process.env.OPENCODE_MODEL ?? "opencode-go/gpt-5.6-luna";
  const relativeFiles = files.map((file) => relative(root, file));
  // Place the message before --file because the CLI treats trailing values as file paths.
  const args = ["run", prompt, "--agent", agent, "--model", model, "--format", "default", ...relativeFiles.flatMap((file) => ["--file", file])];
  return await new Promise((resolveOutput, reject) => {
    const startedAt = Date.now();
    console.log(`  OpenCode: ${stage} iniciada (0%)`);
    const child = spawn(executable, args, {
      cwd: root,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      // Use the real executable when available so prompts remain one argument.
      shell: executable.endsWith(".cmd") || executable.endsWith(".ps1"),
    });
    let stdout = "";
    let stderr = "";
    const timeoutMinutes = Number(process.env.OPENCODE_TIMEOUT_MINUTES ?? "3");
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMinutes * 60 * 1000);
    const heartbeat = setInterval(() => {
      const elapsed = Math.floor((Date.now() - startedAt) / 1000);
      console.log(`  OpenCode: ${stage} en curso (${formatElapsed(elapsed)}; progreso del artículo pendiente)`);
    }, 15_000);
    child.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
    child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
    child.on("error", (error) => {
      clearTimeout(timer);
      clearInterval(heartbeat);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      clearInterval(heartbeat);
      if (timedOut) reject(new Error(`OpenCode superó el límite de ${timeoutMinutes} minutos en ${stage}.`));
      else if (code !== 0) reject(new Error(`OpenCode exited with ${code}: ${stderr.slice(-1000)}`));
      else {
        const elapsed = Math.floor((Date.now() - startedAt) / 1000);
        console.log(`  OpenCode: ${stage} completada (${formatElapsed(elapsed)})`);
        resolveOutput(stdout);
      }
    });
  });
}

async function publishChanges(): Promise<void> {
  try {
    await execFileAsync("git", ["rev-parse", "--is-inside-work-tree"], { cwd: root });
    await execFileAsync("git", ["add", "articles", "drafts", "data/processed.json"], { cwd: root });
    const status = await execFileAsync("git", ["status", "--porcelain"], { cwd: root });
    if (!status.stdout.trim()) {
      console.log("Git: no hay cambios nuevos para publicar.");
      return;
    }
    await execFileAsync("git", ["commit", "-m", "Publish research articles"], { cwd: root });
    await execFileAsync("git", ["push", "origin", "main"], { cwd: root });
    console.log("Git: cambios publicados en origin/main. Netlify iniciará el deploy automáticamente.");
  } catch (error) {
    console.error("Git: artículos generados, pero no se pudieron publicar automáticamente.");
    console.error(error instanceof Error ? error.message : String(error));
    console.error("Configura un repositorio remoto y ejecuta: git push -u origin main");
  }
}

async function fetchText(url: string): Promise<string> {
  const response = await fetch(url, { headers: { "User-Agent": userAgent } });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText} for ${url}`);
  return response.text();
}

async function fetchJson<T>(url: string): Promise<T> {
  return JSON.parse(await fetchText(url)) as T;
}

function textTag(xml: string, tag: string): string {
  return xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`))?.[1] ?? "";
}

function clean(value: string): string {
  return value.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
}

function normalize(value: string): string { return value.toLowerCase().replace(/[^a-z0-9áéíóúüñ]+/g, " ").trim(); }
function slugify(value: string): string { return normalize(value).replace(/[á]/g, "a").replace(/[é]/g, "e").replace(/[í]/g, "i").replace(/[ó]/g, "o").replace(/[úü]/g, "u").replace(/ñ/g, "n").replace(/\s+/g, "-"); }
function topicTerms(topic: string): string[] { return normalize(topic).split(" ").filter((term) => term.length >= 4); }
function isRelevant(paper: Paper): boolean {
  const haystack = normalize(`${paper.title} ${paper.summary}`);
  return topicTerms(paper.matchedTopic).some((term) => haystack.includes(term));
}
function scorePaper(paper: Paper, config: Config): number {
  const haystack = normalize(`${paper.title} ${paper.summary}`);
  const termHits = topicTerms(paper.matchedTopic).filter((term) => haystack.includes(term)).length;
  const titleHits = topicTerms(paper.matchedTopic).filter((term) => normalize(paper.title).includes(term)).length;
  return (paper.source === "PubMed" ? 3 : 2) + termHits * 2 + titleHits * 5;
}
function extract(value: string, start: string, end: string): string { const from = value.indexOf(start); const to = value.lastIndexOf(end); return from >= 0 && to > from ? value.slice(from + start.length, to).trim() : ""; }
function list(values: string[]): string { return values.length ? values.map((value) => `- ${value}`).join("\n") : "- Ninguno detectado"; }
function formatElapsed(seconds: number): string { return `${String(Math.floor(seconds / 60)).padStart(2, "0")}m ${String(seconds % 60).padStart(2, "0")}s`; }
function sleep(milliseconds: number): Promise<void> { return new Promise((resolveSleep) => setTimeout(resolveSleep, milliseconds)); }

function parseReview(value: string): Review {
  try {
    return JSON.parse(value.replace(/^```json\s*/i, "").replace(/```$/i, "").trim()) as Review;
  } catch {
    return { recommendation: "needs-review", accuracyScore: 0, clarityScore: 0, relevanceScore: 0, unsupportedClaims: ["La revisión no devolvió JSON válido."], warnings: [value.slice(0, 1000)], summary: "Revisión manual obligatoria." };
  }
}

async function loadProcessed(): Promise<string[]> {
  if (!existsSync(paths.processed)) return [];
  try { return JSON.parse(await readFile(paths.processed, "utf8")) as string[]; } catch { return []; }
}
async function saveProcessed(processed: string[]): Promise<void> { await writeFile(paths.processed, JSON.stringify([...new Set(processed)], null, 2) + "\n", "utf8"); }
async function log(message: string): Promise<void> { await appendFile(paths.logs, `[${new Date().toISOString()}] ${message}\n`, "utf8"); }

main().catch(async (error) => { console.error(error); await log(`Fatal: ${error instanceof Error ? error.stack : String(error)}`); process.exitCode = 1; });
