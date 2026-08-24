import { readdir, readFile, rm, mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import matter from "gray-matter";
import { marked } from "marked";

type Article = {
  slug: string;
  title: string;
  description: string;
  category: string;
  tags: string[];
  source: string;
  sourceUrl: string;
  publishedAt: string;
  researchScore: number;
  body: string;
};

const root = resolve(import.meta.dirname, "..");
const articlesDir = join(root, "articles");
const distDir = join(root, "dist");

async function main(): Promise<void> {
  await rm(distDir, { recursive: true, force: true });
  await mkdir(join(distDir, "articles"), { recursive: true });
  const files = (await readdir(articlesDir, { withFileTypes: true })).filter((entry) => entry.isFile() && entry.name.endsWith(".md"));
  const articles = await Promise.all(files.map(async (entry) => readArticle(entry.name)));
  articles.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));

  await writeFile(join(distDir, "index.html"), layout("Research Feed", homePage(articles)), "utf8");
  for (const article of articles) {
    await writeFile(join(distDir, "articles", `${article.slug}.html`), layout(article.title, articlePage(article)), "utf8");
  }
  await writeFile(join(distDir, "styles.css"), styles, "utf8");
  console.log(`Site built: ${articles.length} article(s) in ${distDir}`);
}

async function readArticle(fileName: string): Promise<Article> {
  const source = await readFile(join(articlesDir, fileName), "utf8");
  const parsed = matter(source);
  const data = parsed.data as Record<string, unknown>;
  return {
    slug: fileName.replace(/\.md$/, ""),
    title: String(data.title ?? fileName),
    description: String(data.description ?? ""),
    category: String(data.category ?? "Research"),
    tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
    source: String(data.source ?? ""),
    sourceUrl: String(data.sourceUrl ?? ""),
    publishedAt: String(data.publishedAt ?? ""),
    researchScore: Number(data.researchScore ?? 0),
    body: parsed.content,
  };
}

function homePage(articles: Article[]): string {
  const cards = articles.length ? articles.map(articleCard).join("\n") : `<div class="empty-state">Aún no hay artículos publicados.</div>`;
  const categories = [...new Set(articles.map((article) => article.category))];
  return `<main class="shell">
    <header class="hero">
      <div class="eyebrow"><span class="prompt">$</span> research-feed --public</div>
      <h1>Noticias de investigación<br><span>para construir el futuro</span></h1>
      <p class="hero-copy">Papers sobre IA, realidad extendida, simulación médica y robótica convertidos en historias claras y accionables.</p>
      <div class="status-line"><span class="status-dot"></span> OPEN_CODE_LOCAL <span class="separator">/</span> ${articles.length} ARTÍCULOS <span class="separator">/</span> ACTUALIZACIÓN AUTOMÁTICA</div>
    </header>
    <section class="toolbar" aria-label="Filtros de artículos">
      <label class="search"><span>⌕</span><input id="search" type="search" placeholder="Buscar investigación..." autocomplete="off"></label>
      <div class="filters"><button class="filter active" data-category="all">Todos</button>${categories.map((category) => `<button class="filter" data-category="${escapeAttr(category)}">${escapeHtml(category)}</button>`).join("")}</div>
    </section>
    <section class="section-heading"><div><span class="section-index">01</span><h2>Últimos hallazgos</h2></div><span class="section-note">/ ordenados por fecha</span></section>
    <section class="article-grid" id="article-grid">${cards}</section>
    <footer class="footer"><span>RESEARCH_FEED</span><span>GENERADO CON OPEN_CODE</span><span>FUENTES: ARXIV + PUBMED</span></footer>
  </main>`;
}

function articleCard(article: Article): string {
  return `<article class="card" data-title="${escapeAttr(`${article.title} ${article.description} ${article.tags.join(" ")}`)}" data-category="${escapeAttr(article.category)}">
    <div class="card-top"><span class="category">${escapeHtml(article.category)}</span><span class="score">SCORE ${article.researchScore || "--"}</span></div>
    <h3><a href="/articles/${article.slug}.html">${escapeHtml(article.title)}</a></h3>
    <p>${escapeHtml(article.description)}</p>
    <div class="card-bottom"><span>${escapeHtml(article.source)} · ${escapeHtml(article.publishedAt)}</span><a class="read-link" href="/articles/${article.slug}.html">Leer artículo <span>↗</span></a></div>
  </article>`;
}

function articlePage(article: Article): string {
  const tags = article.tags.map((tag) => `<span class="tag">#${escapeHtml(tag)}</span>`).join("");
  return `<main class="shell article-shell">
    <nav class="nav"><a href="/" class="brand"><span class="prompt">$</span> research-feed</a><a href="/" class="back">← Volver a noticias</a></nav>
    <article class="article">
      <div class="article-meta"><span class="category">${escapeHtml(article.category)}</span><span>${escapeHtml(article.source)} · ${escapeHtml(article.publishedAt)}</span><span>SCORE ${article.researchScore || "--"}</span></div>
      <h1>${escapeHtml(article.title)}</h1>
      <p class="lead">${escapeHtml(article.description)}</p>
      <div class="tags">${tags}</div>
      <div class="article-body">${marked.parse(article.body)}</div>
      <a class="source-button" href="${escapeAttr(article.sourceUrl)}" target="_blank" rel="noreferrer">Ver fuente original ↗</a>
    </article>
  </main>`;
}

function layout(title: string, content: string): string {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="description" content="AI Research News Platform"><title>${escapeHtml(title)} · Research Feed</title><link rel="stylesheet" href="/styles.css"></head><body>${content}${homeScript}</body></html>`;
}

function escapeHtml(value: string): string { return value.replace(/[&<>'"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[character] ?? character); }
function escapeAttr(value: string): string { return escapeHtml(value); }

const homeScript = `<script>const search=document.querySelector('#search');const cards=[...document.querySelectorAll('.card')];const filters=[...document.querySelectorAll('.filter')];function filter(){const q=(search?.value||'').toLowerCase();const active=document.querySelector('.filter.active')?.dataset.category||'all';cards.forEach(card=>{const matchesText=card.dataset.title.toLowerCase().includes(q);const matchesCategory=active==='all'||card.dataset.category===active;card.hidden=!(matchesText&&matchesCategory)})}search?.addEventListener('input',filter);filters.forEach(button=>button.addEventListener('click',()=>{filters.forEach(item=>item.classList.remove('active'));button.classList.add('active');filter()}));</script>`;

const styles = `@import url('https://fonts.googleapis.com/css2?family=DM+Mono:wght@400;500&family=Space+Grotesk:wght@400;500;600;700&display=swap');
:root{--bg:#0b0d0f;--panel:#111518;--line:#273137;--muted:#859199;--text:#e7eeed;--green:#8be28b;--cyan:#73d9e7;--amber:#e7bc73}*{box-sizing:border-box}html{background:var(--bg)}body{margin:0;background:radial-gradient(circle at 80% -10%,#183139 0,transparent 32rem),var(--bg);color:var(--text);font-family:'Space Grotesk',sans-serif}a{color:inherit;text-decoration:none}.shell{width:min(1180px,calc(100% - 48px));margin:auto}.hero{padding:84px 0 60px;border-bottom:1px solid var(--line)}.eyebrow,.status-line,.category,.score,.section-index,.section-note,.footer,.tag,.article-meta,.prompt{font-family:'DM Mono',monospace}.eyebrow{color:var(--cyan);font-size:13px;letter-spacing:.04em}.prompt{color:var(--green);margin-right:8px}.hero h1{font-size:clamp(42px,7vw,86px);line-height:.98;letter-spacing:-.07em;margin:30px 0 24px;max-width:900px}.hero h1 span{color:var(--green)}.hero-copy{color:var(--muted);font-size:18px;line-height:1.6;max-width:600px}.status-line{font-size:11px;color:var(--green);margin-top:36px}.separator{color:var(--line);padding:0 10px}.status-dot{display:inline-block;width:7px;height:7px;background:var(--green);border-radius:50%;margin-right:8px;box-shadow:0 0 12px var(--green)}.toolbar{display:flex;gap:24px;align-items:center;padding:24px 0;flex-wrap:wrap}.search{display:flex;align-items:center;gap:10px;background:var(--panel);border:1px solid var(--line);padding:12px 15px;min-width:280px;flex:1;color:var(--muted)}.search input{border:0;outline:0;background:none;color:var(--text);font:14px 'DM Mono',monospace;width:100%}.filters{display:flex;gap:8px;flex-wrap:wrap}.filter{border:1px solid var(--line);background:transparent;color:var(--muted);font:12px 'DM Mono',monospace;padding:10px 13px;cursor:pointer}.filter:hover,.filter.active{color:var(--bg);background:var(--green);border-color:var(--green)}.section-heading{display:flex;justify-content:space-between;align-items:end;margin:38px 0 18px}.section-heading>div{display:flex;align-items:center;gap:16px}.section-index{color:var(--green);font-size:12px}.section-heading h2{font-size:27px;margin:0;letter-spacing:-.04em}.section-note{font-size:11px;color:var(--muted)}.article-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:14px}.card{background:linear-gradient(135deg,#12191c,#0e1214);border:1px solid var(--line);padding:24px;min-height:255px;display:flex;flex-direction:column;transition:border-color .2s,transform .2s}.card:hover{border-color:#55747a;transform:translateY(-2px)}.card[hidden]{display:none}.card-top,.card-bottom,.article-meta{display:flex;justify-content:space-between;gap:16px}.category{font-size:11px;color:var(--cyan);text-transform:uppercase}.score{font-size:10px;color:var(--amber)}.card h3{font-size:25px;line-height:1.12;letter-spacing:-.04em;margin:30px 0 12px}.card h3 a:hover{color:var(--green)}.card p{color:var(--muted);line-height:1.55;margin:0;max-width:620px}.card-bottom{font:11px 'DM Mono',monospace;color:var(--muted);margin-top:auto;padding-top:28px}.read-link{color:var(--green)}.read-link span{font-size:16px}.empty-state{border:1px dashed var(--line);padding:60px;color:var(--muted);font-family:'DM Mono',monospace}.footer{display:flex;justify-content:space-between;border-top:1px solid var(--line);margin-top:80px;padding:24px 0 36px;color:#536168;font-size:10px}.nav{display:flex;justify-content:space-between;padding:28px 0;border-bottom:1px solid var(--line);font:12px 'DM Mono',monospace}.brand{color:var(--text)}.back{color:var(--green)}.article{max-width:820px;margin:80px auto 120px}.article-meta{font-size:11px;color:var(--muted);flex-wrap:wrap}.article h1{font-size:clamp(38px,6vw,72px);line-height:1;letter-spacing:-.065em;margin:32px 0 24px}.lead{font-size:21px;line-height:1.5;color:var(--muted);border-left:2px solid var(--green);padding-left:20px}.tags{display:flex;gap:8px;flex-wrap:wrap;margin:28px 0 55px}.tag{font-size:11px;color:var(--cyan)}.article-body{font-size:18px;line-height:1.75}.article-body h1,.article-body h2,.article-body h3{line-height:1.15;letter-spacing:-.04em;margin-top:48px}.article-body h2{font-size:32px}.article-body h3{font-size:24px}.article-body p{color:#c4cfce}.article-body a{color:var(--cyan);text-decoration:underline}.article-body blockquote{border-left:2px solid var(--amber);margin-left:0;padding-left:20px;color:var(--muted)}.source-button{display:inline-block;margin-top:50px;border:1px solid var(--green);color:var(--green);font:12px 'DM Mono',monospace;padding:13px 16px}.source-button:hover{background:var(--green);color:var(--bg)}
@media(max-width:700px){.shell{width:min(100% - 28px,1180px)}.hero{padding:50px 0 42px}.hero h1{font-size:48px}.hero-copy{font-size:16px}.status-line{line-height:2}.article-grid{grid-template-columns:1fr}.toolbar{align-items:stretch}.search{min-width:100%}.section-heading{align-items:start;gap:12px;flex-direction:column}.section-note{margin-left:29px}.footer{gap:14px;flex-direction:column}.article{margin:52px auto 80px}.article-body{font-size:17px}}
`;

main().catch((error) => { console.error(error); process.exitCode = 1; });
