// scheduled/publish.js — deterministic daily article publisher (runs in GitHub Actions).
// Publishes AT MOST ONE staged article per run: the earliest manifest entry whose
// date is reached and that is not yet published. Then wires it into the hub,
// sitemap, llms.txt and file-list.json, and leaves the commit+push to the workflow.
// Usage: node scheduled/publish.js [YYYY-MM-DD]  (default: today, UTC)
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const MANIFEST = path.join(__dirname, 'manifest.json');

function fail(msg) { console.error('publish.js: ' + msg); process.exit(1); }

const dayArg = (process.argv[2] || '').trim();
const today = dayArg || new Date().toISOString().slice(0, 10);
if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) fail('bad date: ' + today);

const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
const due = manifest.entries
  .filter(e => !e.published && e.date <= today)
  .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))[0];

if (!due) { console.log('publish.js: nothing due on ' + today); process.exit(0); }

// 1. Copy staged page -> articles/, stamp date, drop staged noindex.
const staged = fs.readFileSync(path.join(ROOT, due.file), 'utf8');
if (!staged.includes('__PUBLISH_DATE__')) fail('staged file missing date placeholder: ' + due.file);
if (!staged.includes('<meta name="robots" content="noindex">')) fail('staged file missing noindex guard: ' + due.file);
const page = staged
  .split('__PUBLISH_DATE__').join(due.date)
  .replace('<meta name="robots" content="noindex">\n', '');
const articlePath = path.join(ROOT, 'articles', due.slug + '.html');
if (fs.existsSync(articlePath)) fail('already exists: articles/' + due.slug + '.html');
if (/__PUBLISH_DATE__/.test(page)) fail('date placeholder survived in ' + due.slug);
if (/<meta name="robots" content="noindex">/.test(page)) fail('noindex survived in ' + due.slug);
fs.writeFileSync(articlePath, page);

// Cluster + series descriptor per slug (no Keyword labels in public HTML —
// the keyword lives in <title>, <h1> and the slug only, per editorial policy).
const CLUSTERS = {
  'mendeley-alternatives-offline': ['Tool migrations &amp; comparisons', 'Migration off Mendeley'],
  'citavi-alternative-offline': ['Tool migrations &amp; comparisons', 'Migration off Citavi'],
  'endnote-alternative-offline': ['Tool migrations &amp; comparisons', 'Migration off EndNote'],
  'paperpile-alternative-offline': ['Tool migrations &amp; comparisons', 'Migration off Paperpile'],
  'zotero-alternatives-visual-learners': ['Tool migrations &amp; comparisons', 'Visual-learner setup'],
  'local-alternative-cloud-document-managers': ['Tool migrations &amp; comparisons', 'Ownership &amp; architecture'],
  'secure-local-pdf-management': ['Offline &amp; security workflows', 'Privacy &amp; threat model'],
  'offline-pdf-organizer': ['Offline &amp; security workflows', 'Filing system at scale'],
  'local-pdf-manager-visual-linking': ['Offline &amp; security workflows', 'Spatial &amp; visual mapping'],
  'offline-reference-manager-doctoral-students': ['Academic &amp; doctoral systems', 'Doctoral literature review'],
  'manage-bibtex-files-offline-windows': ['Academic &amp; doctoral systems', 'BibTeX &amp; LaTeX workflow'],
  'organize-literature-review-offline': ['Academic &amp; doctoral systems', 'Literature review system'],
  'track-document-views-offline': ['Offline &amp; security workflows', 'Private reading history'],
  'make-scanned-documents-searchable-offline-windows': ['Offline &amp; security workflows', 'Local OCR &amp; text discovery'],
  'organize-audit-evidence-documents-windows': ['Offline &amp; security workflows', 'Evidence &amp; audit filing'],
  'how-to-replace-nested-folders-for-research-documents': ['Offline &amp; security workflows', 'Replacing deep folder trees'],
  'find-duplicate-pdfs-offline-windows': ['Offline &amp; security workflows', 'Duplicate-file cleanup'],
  'rename-pdf-files-offline-windows': ['Offline &amp; security workflows', 'Batch renaming &amp; file identity'],
  'backup-pdf-library-offline-windows': ['Offline &amp; security workflows', 'Backup &amp; restore verification'],
  'merge-and-split-pdf-files-offline-windows': ['Offline &amp; security workflows', 'PDF merging &amp; splitting'],
  'compress-pdf-files-offline-windows': ['Offline &amp; security workflows', 'PDF compression'],
  'password-protect-pdf-files-offline-windows': ['Offline &amp; security workflows', 'PDF password protection'],
  'repair-corrupt-pdf-files-offline-windows': ['Offline &amp; security workflows', 'PDF repair &amp; recovery'],
  'redact-pdf-files-offline-windows': ['Offline &amp; security workflows', 'PDF redaction &amp; sanitization'],
  'extract-tables-from-pdf-files-offline-windows': ['Offline &amp; security workflows', 'PDF table extraction'],
  'add-page-numbers-to-pdf-files-offline-windows': ['Offline &amp; security workflows', 'PDF page numbering'],
  'add-bookmarks-to-pdf-files-offline-windows': ['Offline &amp; security workflows', 'PDF bookmarks &amp; outlines'],
  'crop-pdf-files-offline-windows': ['Offline &amp; security workflows', 'PDF page-box cropping'],
};
const hubPath = path.join(ROOT, 'articles.html');
const hub = fs.readFileSync(hubPath, 'utf8');
// 2. Hub index: insert newest-first card at the top of its collection cluster.
const cluster = CLUSTERS[due.slug] || ['Research guides', due.keyword];
const card = [
  '    <div class="card">',
  '      <span class="tag">' + cluster[0] + '</span>',
  '      <h3><a href="/articles/' + due.slug + '">' + due.title + '</a></h3>',
  '      <p class="micro">Published ' + due.date + ' · ' + due.minutes + '-minute read · ' + cluster[1] + '</p>',
  '      <p>' + due.blurb + '</p>',
  '    </div>'
].join('\n');
const marker = '<!-- ARTICLE-INDEX:START';
const mi = hub.indexOf(marker);
if (mi < 0) fail('hub marker missing in articles.html');
// Insert at the top of the matching collection cluster section so each cluster stays newest-first.
// (Sections carry data-cluster for the filter pills; cards inherit their section.)
const clusterKey = {
  'Tool migrations &amp; comparisons': 'migrations',
  'Offline &amp; security workflows': 'offline-security',
  'Academic &amp; doctoral systems': 'doctoral',
}[cluster[0]];
if (!clusterKey) fail('no cluster key for ' + cluster[0]);
const secOpen = '<section class="cluster" data-cluster="' + clusterKey + '"';
const secIdx = hub.indexOf(secOpen);
if (secIdx < 0) fail('hub cluster section missing: ' + secOpen);
// Insert right after the section's intro paragraph (p.sub), i.e. above its first card.
const subCloseTag = '</p>';
const subIdx = hub.indexOf(subCloseTag, secIdx);
if (subIdx < 0) fail('hub cluster section has no intro paragraph: ' + clusterKey);
const insertAt = subIdx + subCloseTag.length + 1;
const hub2 = hub.slice(0, insertAt) + card + '\n' + hub.slice(insertAt);
if (hub2.includes('/articles/' + due.slug + '.html')) fail('hub must use pretty URLs (no .html)');

// 2b. A–Z shelf: keep #azList alphabetically sorted by title (data-t = lowercase title).
const azOpen = '<ul id="azList">';
const azIdx = hub2.indexOf(azOpen);
if (azIdx < 0) fail('hub A–Z list missing: ' + azOpen);
const azCloseIdx = hub2.indexOf('</ul>', azIdx);
if (azCloseIdx < 0) fail('hub A–Z list unclosed');
const azInner = hub2.slice(azIdx + azOpen.length, azCloseIdx);
const azItems = azInner.match(/<li data-t="[^"]*">[\s\S]*?<\/li>/g) || [];
const azKey = due.title.toLowerCase();
if (azItems.some(li => li.includes('/articles/' + due.slug + '">'))) fail('A–Z already lists ' + due.slug);
azItems.push('    <li data-t="' + azKey.replace(/"/g, '') + '"><a href="/articles/' + due.slug + '">' + due.title + '</a></li>');
azItems.sort((a, b) => {
  const ka = a.match(/data-t="([^"]*)"/)[1], kb = b.match(/data-t="([^"]*)"/)[1];
  return ka < kb ? -1 : ka > kb ? 1 : 0;
});
const hub2b = hub2.slice(0, azIdx + azOpen.length) + '\n' + azItems.join('\n') + '\n  ' + hub2.slice(azCloseIdx);
// 2c. Date shelf: keep #dateList newest-first by slot date (data-d).
const dateOpen = '<ul id="dateList">';
const dateIdx = hub2b.indexOf(dateOpen);
if (dateIdx < 0) fail('hub date list missing: ' + dateOpen);
const dateCloseIdx = hub2b.indexOf('</ul>', dateIdx);
if (dateCloseIdx < 0) fail('hub date list unclosed');
const dateInner = hub2b.slice(dateIdx + dateOpen.length, dateCloseIdx);
const dateItems = dateInner.match(/<li data-d="[^"]*">[\s\S]*?<\/li>/g) || [];
if (dateItems.some(li => li.includes('/articles/' + due.slug + '">'))) fail('date list already lists ' + due.slug);
dateItems.push('    <li data-d="' + due.date + '"><a href="/articles/' + due.slug + '">' + due.title + '</a> <span class="micro">· ' + due.date + '</span></li>');
dateItems.sort((a, b) => {
  const ka = a.match(/data-d="([^"]*)"/)[1], kb = b.match(/data-d="([^"]*)"/)[1];
  return ka === kb ? 0 : (ka < kb ? 1 : -1);
});
const hub3 = hub2b.slice(0, dateIdx + dateOpen.length) + '\n' + dateItems.join('\n') + '\n  ' + hub2b.slice(dateCloseIdx);
fs.writeFileSync(hubPath, hub3);

// 3. Sitemap: add article URL + bump hub lastmod.
const smPath = path.join(ROOT, 'sitemap.xml');
let sm = fs.readFileSync(smPath, 'utf8');
const smEntry = '  <url><loc>https://visidocsverse.com/articles/' + due.slug +
  '</loc><lastmod>' + due.date + '</lastmod><changefreq>monthly</changefreq><priority>0.7</priority></url>\n';
if (sm.includes('/articles/' + due.slug + '</loc>')) fail('sitemap already lists ' + due.slug);
sm = sm.replace('</urlset>', smEntry + '</urlset>');
sm = sm.replace(
  /(<loc>https:\/\/visidocsverse\.com\/articles<\/loc><lastmod>)\d{4}-\d{2}-\d{2}(<\/lastmod>)/,
  '$1' + due.date + '$2'
);
fs.writeFileSync(smPath, sm);

// 4. llms.txt: file under its topic cluster (newest first).
const llPath = path.join(ROOT, 'llms.txt');
let ll = fs.readFileSync(llPath, 'utf8');
const llLine = '- ' + due.title + ' :: https://visidocsverse.com/articles/' + due.slug + ' :: ' + due.meta + '\n';
const llHead = {
  'Tool migrations &amp; comparisons': '### Tool Migrations',
  'Offline &amp; security workflows': '### Offline & Security Workflows',
  'Academic &amp; doctoral systems': '### Academic & Doctoral Systems',
}[cluster[0]];
if (!llHead) fail('no llms cluster for ' + due.slug);
const hi = ll.indexOf(llHead);
if (hi < 0) fail('llms cluster header missing: ' + llHead);
const nlEnd = ll.indexOf('\n', hi);
if (nlEnd < 0) fail('llms cluster header has no newline: ' + llHead);
ll = ll.slice(0, nlEnd + 1) + '\n' + llLine + ll.slice(nlEnd + 1);
fs.writeFileSync(llPath, ll);

// 5. file-list.json: register the new article file.
const flPath = path.join(ROOT, 'file-list.json');
const fl = JSON.parse(fs.readFileSync(flPath, 'utf8'));
const flEntry = 'articles/' + due.slug + '.html';
if (!fl.files.includes(flEntry)) fl.files.push(flEntry);
fs.writeFileSync(flPath, JSON.stringify(fl));

// 6. Mark published in manifest.
due.published = true;
due.publishedDate = today;
fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n');

console.log('publish.js: published ' + due.slug + ' for ' + due.date);
