import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const distDir = path.resolve('dist');

function getAllHtmlFiles(dir) {
  let results = [];
  const list = fs.readdirSync(dir);
  for (const file of list) {
    const fullPath = path.join(dir, file);
    const stat = fs.statSync(fullPath);
    if (stat.isDirectory()) {
      results = results.concat(getAllHtmlFiles(fullPath));
    } else if (file.endsWith('.html')) {
      results.push(fullPath);
    }
  }
  return results;
}

const expectedOrigin = (process.env.PUBLIC_SITE_URL || 'https://uploadright.pages.dev').replace(/\/$/, '');

test('SEO Audit: All static pages have title, meta description, canonical, h1 and valid JSON-LD', () => {
  const htmlFiles = getAllHtmlFiles(distDir);
  assert.ok(htmlFiles.length >= 35, `Expected at least 35 HTML pages, found ${htmlFiles.length}`);

  for (const filePath of htmlFiles) {
    const content = fs.readFileSync(filePath, 'utf-8');
    const relativePath = path.relative(distDir, filePath);

    // Title Check
    const titleMatch = content.match(/<title>([^<]+)<\/title>/);
    assert.ok(titleMatch, `Missing <title> in ${relativePath}`);
    const title = titleMatch[1].trim();
    assert.ok(title.length >= 10, `Title too short in ${relativePath}: "${title}"`);

    // Meta Description Check
    const descMatch = content.match(/<meta\s+name=["']description["']\s+content=["']([^"']+)["']/i);
    assert.ok(descMatch, `Missing meta description in ${relativePath}`);
    const desc = descMatch[1].trim();
    assert.ok(desc.length >= 40, `Meta description too short in ${relativePath}: "${desc}"`);

    // Canonical Tag Check (Must match dynamic site URL)
    const canonicalMatch = content.match(/<link\s+rel=["']canonical["']\s+href=["']([^"']+)["']/i);
    assert.ok(canonicalMatch, `Missing canonical link in ${relativePath}`);
    assert.ok(
      canonicalMatch[1].startsWith(expectedOrigin),
      `Canonical URL must start with ${expectedOrigin} in ${relativePath}, got: ${canonicalMatch[1]}`
    );

    // H1 Heading Check
    const h1Match = content.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    assert.ok(h1Match, `Missing <h1> in ${relativePath}`);

    // JSON-LD Check
    const jsonLdMatches = content.matchAll(/<script\s+type=["']application\/ld\+json["']>([\s\S]*?)<\/script>/gi);
    for (const match of jsonLdMatches) {
      assert.doesNotThrow(() => {
        JSON.parse(match[1]);
      }, `Invalid JSON-LD schema in ${relativePath}`);
    }
  }
});

test('Competitor & Traffic Hubs: /image-resizer and /signature-compressor are full static routes', () => {
  // /image-resizer (Competitor's 46% traffic driver)
  const imageResizerPath = path.join(distDir, 'image-resizer', 'index.html');
  assert.ok(fs.existsSync(imageResizerPath), '/image-resizer must exist as a pre-rendered static route');
  const imageResizerHtml = fs.readFileSync(imageResizerPath, 'utf-8');
  assert.ok(imageResizerHtml.includes('Online Image Resizer'), '/image-resizer must include target H1 keyword "Online Image Resizer"');
  assert.ok(imageResizerHtml.includes('Photo Resize in KB') || imageResizerHtml.includes('photo resize in kb'), '/image-resizer must include target phrase "Photo Resize in KB"');

  // /signature-compressor
  const sigCompressorPath = path.join(distDir, 'signature-compressor', 'index.html');
  assert.ok(fs.existsSync(sigCompressorPath), '/signature-compressor must exist as a pre-rendered static route');
  const sigCompressorHtml = fs.readFileSync(sigCompressorPath, 'utf-8');
  assert.ok(sigCompressorHtml.includes('Signature Compressor'), '/signature-compressor must include target keyword "Signature Compressor"');
});

test('Legal Pages Deduplication: /terms is canonical and /terms-of-service redirects', () => {
  const termsPath = path.join(distDir, 'terms', 'index.html');
  assert.ok(fs.existsSync(termsPath), '/terms must exist as canonical Terms page');

  const termsOfServicePath = path.join(distDir, 'terms-of-service', 'index.html');
  assert.ok(!fs.existsSync(termsOfServicePath), '/terms-of-service must NOT exist as duplicate static page');

  const redirectsPath = path.join(distDir, '_redirects');
  assert.ok(fs.existsSync(redirectsPath), '_redirects must exist');
  const redirectsContent = fs.readFileSync(redirectsPath, 'utf-8');
  assert.ok(redirectsContent.includes('/terms-of-service /terms 301'), '_redirects must 301 redirect /terms-of-service to /terms');
});

test('Broken Link Audit: All internal links across all pages resolve to valid routes', () => {
  const htmlFiles = getAllHtmlFiles(distDir);
  const internalLinkRegex = /<a\s+[^>]*?href=["'](\/[^"#'?]*)["']/gi;
  const missingTargets = new Set();

  for (const filePath of htmlFiles) {
    const content = fs.readFileSync(filePath, 'utf-8');
    let match;
    while ((match = internalLinkRegex.exec(content)) !== null) {
      const linkPath = match[1];
      if (linkPath === '' || linkPath === '/') continue;
      if (linkPath.endsWith('.xml') || linkPath.endsWith('.txt') || linkPath.endsWith('.png') || linkPath.endsWith('.svg') || linkPath.endsWith('.ico') || linkPath.endsWith('.css') || linkPath.endsWith('.js')) {
        const assetFile = path.join(distDir, linkPath.slice(1));
        if (!fs.existsSync(assetFile)) {
          missingTargets.add(`${linkPath} (referenced in ${path.relative(distDir, filePath)})`);
        }
        continue;
      }

      // Check if dist/<linkPath>/index.html or dist/<linkPath>.html exists
      const cleanPath = linkPath.replace(/^\//, '').replace(/\/$/, '');
      const candidate1 = path.join(distDir, cleanPath, 'index.html');
      const candidate2 = path.join(distDir, `${cleanPath}.html`);

      // Check redirects file as well
      const redirectsFile = path.join(distDir, '_redirects');
      const isRedirected = fs.existsSync(redirectsFile) && fs.readFileSync(redirectsFile, 'utf-8').includes(`/${cleanPath} `);

      if (!fs.existsSync(candidate1) && !fs.existsSync(candidate2) && !isRedirected) {
        missingTargets.add(`Route /${cleanPath} referenced in ${path.relative(distDir, filePath)}`);
      }
    }
  }

  assert.deepEqual(Array.from(missingTargets), [], `Found broken internal links:\n${Array.from(missingTargets).join('\n')}`);
});

test('Cloudflare Deployment Artifacts: Robots, sitemap, headers, redirects exist', () => {
  assert.ok(fs.existsSync(path.join(distDir, 'robots.txt')), 'robots.txt must exist in dist');
  assert.ok(fs.existsSync(path.join(distDir, 'sitemap-index.xml')), 'sitemap-index.xml must exist in dist');
  assert.ok(fs.existsSync(path.join(distDir, '_headers')), '_headers must exist in dist');
  assert.ok(fs.existsSync(path.join(distDir, '_redirects')), '_redirects must exist in dist');
  assert.ok(fs.existsSync(path.join(distDir, 'favicon.svg')), 'favicon.svg must exist in dist');

  // Verify robots.txt contains sitemap URL
  const robotsContent = fs.readFileSync(path.join(distDir, 'robots.txt'), 'utf-8');
  assert.ok(robotsContent.includes('Sitemap:'), 'robots.txt must declare Sitemap:');
  assert.ok(robotsContent.includes(expectedOrigin), `robots.txt must reference ${expectedOrigin}`);
});

test('Priority exam pages match verified upload ranges and use their live canonical URLs', () => {
  const presets = JSON.parse(fs.readFileSync('src/data/presets.json', 'utf8'));
  const sitemap = fs.readFileSync(path.join(distDir, 'sitemap-0.xml'), 'utf8');
  const home = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
  const cases = [
    ['jee', 10, 200, 10, 100, '2027 Information Bulletin'],
    ['upsc', 20, 200, 20, 100, 'three times'],
    ['ibps-po', 20, 50, 10, 20, 'CRP PO/MT-XVI']
  ];
  for (const [slug, pMin, pMax, sMin, sMax, detail] of cases) {
    const { slots } = presets.find(preset => preset.slug === slug);
    assert.deepEqual(slots.slice(0, 2).map(slot => [slot.minKB, slot.maxKB]), [[pMin, pMax], [sMin, sMax]]);
    const html = fs.readFileSync(path.join(distDir, slug, 'index.html'), 'utf8');
    assert.ok(html.includes('rel="canonical" href="' + expectedOrigin + '/' + slug + '/"'));
    assert.ok(sitemap.includes('<loc>' + expectedOrigin + '/' + slug + '/</loc>'));
    assert.ok(home.includes('href="/' + slug + '/"'));
    assert.match(html.slice(0, html.indexOf('id="studio"')), /Photo and signature upload limits/);
    assert.ok(html.includes(detail), slug + ' is missing the cycle or instructions');
  }
  const upsc = presets.find(preset => preset.slug === 'upsc');
  assert.ok(!upsc.slots[0].defaultNameDate && !upsc.slots[0].placardDefault);
  const redirects = fs.readFileSync(path.join(distDir, '_redirects'), 'utf8');
  for (const [old, current] of [['jee-main-photo-resizer', 'jee'], ['upsc-photo-resizer', 'upsc']]) {
    assert.ok(redirects.includes('/' + old + '/ /' + current + '/ 301'));
    assert.ok(!sitemap.includes('/' + old + '/</loc>'));
  }
});

test('SSC GD page labels the 2026 cycle and offers only signature preparation', () => {
  const gd = fs.readFileSync(path.join(distDir, 'ssc-gd', 'index.html'), 'utf-8');
  assert.match(gd, /2026 cycle reference only/);
  assert.match(gd, /Take your live photo in the SSC application/);
  assert.match(gd, /Notice_of_CTGD_2026\.pdf#page=48/);
  assert.match(gd, /id="spec-dimensions"[^>]*>709×236 px/);
  assert.match(gd, /id="spec-dpi"[^>]*>JPG · 300 DPI/);
  assert.doesNotMatch(gd, /id="(?:btn-camera|btn-sample|top-tab-namedate)"/);
  const generic = fs.readFileSync(path.join(distDir, 'ssc-photo-resizer', 'index.html'), 'utf-8');
  assert.match(generic, /href="\/ssc-gd\/"/);
  assert.match(generic, /not requirements that apply to every SSC exam/);
});
