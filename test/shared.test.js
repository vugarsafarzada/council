// Author: Vugar Safarzada
import test from 'node:test';
import assert from 'node:assert/strict';
import { stripEmDash, mentionedIds, findMentions, findTopicRefs, findMessageRefs } from '../public/shared/text.js';
import { renderMarkdown } from '../public/shared/markdown.js';
import { parseFrontmatter, cleanFiles } from '../lib/skills.js';
import { isPrivateAddress, cleanName } from '../lib/files.js';
import { cleanSvg, snapColor } from '../lib/avatar.js';
import { splitCommand } from '../lib/agents.js';
import { parseSkillLink } from '../lib/skill-link.js';
import { claudeModels, codexModels } from '../lib/engine.js';
import { fitEffort } from '../public/shared/catalog.js';

const people = [{ id: 'a', name: 'Aysel' }, { id: 'i', name: 'İlham' }, { id: 'r', name: 'Rəşad' }];

test('em dash never survives', () => {
  assert.equal(stripEmDash('bir \u2014 iki'), 'bir, iki');
  assert.equal(stripEmDash('\u2014 maddə\n  \u2014 alt'), '- maddə\n  - alt');
  assert.equal(stripEmDash('son \u2014\nyeni'), 'son\nyeni');
});

test('mentions accept Azerbaijani case and suffixes, skip emails', () => {
  assert.deepEqual(mentionedIds('@ayselin fikri, @İLHAM?', people), ['a', 'i']);
  assert.deepEqual(mentionedIds('yaz: ad@aysel.com', people), []);
  assert.deepEqual(mentionedIds('@hamı baxsın', people), ['all']);
  assert.deepEqual(findMentions('salam @Rəşad', people), [{ start: 6, end: 12, id: 'r' }]);
});

test('markdown escapes html and renders structure', () => {
  assert.equal(renderMarkdown('<img src=x onerror=1> **qalın**'), '<p>&lt;img src=x onerror=1&gt; <strong>qalın</strong></p>');
  assert.equal(renderMarkdown('[x](javascript:alert(1))').includes('<a'), false);
  assert.match(renderMarkdown('bax https://a.az/b?x=1&y=2.'), /href="https:\/\/a\.az\/b\?x=1&amp;y=2"/);
  assert.match(renderMarkdown('1. bir\n2. iki\n   - alt'), /^<ol><li>bir<\/li><li>iki<ul><li>alt<\/li><\/ul><\/li><\/ol>$/);
  assert.match(renderMarkdown('| a | b |\n|---|---|\n| 1 | 2 |'), /<td>2<\/td>/);
  assert.match(renderMarkdown('```js\n<b>**x**\n```'), /<code>&lt;b&gt;\*\*x\*\*<\/code>/);
  assert.equal(renderMarkdown('2*3*4 və `a*b*c`'), '<p>2*3*4 və <code>a*b*c</code></p>');
  assert.match(renderMarkdown('[a"b](https://x.az/"onmouseover=1)'), /href="https:\/\/x\.az\/&quot;onmouseover=1"/);
  assert.match(renderMarkdown('[`npm` paketi](https://x.az)'), /<a [^>]+><code>npm<\/code> paketi<\/a>/);
  assert.equal(renderMarkdown('```npm start```\nsonra **bax**'), '<p><code>npm start</code><br>sonra <strong>bax</strong></p>');
});

test('frontmatter handles quotes and folded text', () => {
  assert.deepEqual(parseFrontmatter('---\nname: x\ndescription: >\n  bir\n  iki\n---\n'), { name: 'x', description: 'bir iki' });
  assert.equal(parseFrontmatter('---\nname: "q"\ndescription: \'d: e\'\n---').description, 'd: e');
});

test('downloaded skills keep only safe text files', () => {
  const kept = cleanFiles([
    { path: '../../evil.md', contents: 'x' }, { path: '/abs.md', contents: 'x' }, { path: 'run.sh', contents: 'x' },
    { path: 'references/a.md', contents: 'a \u2014 b' }, { path: '.claude/settings.json', contents: '{}' }, { path: 'SKILL.md', contents: 's' },
  ]);
  assert.deepEqual(kept, [{ path: 'SKILL.md', contents: 's' }, { path: 'references/a.md', contents: 'a, b' }]);
});

test('private addresses are refused', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.0.1', '169.254.169.254', '::1', '::ffff:127.0.0.1', 'fd00::1', 'x']) assert.equal(isPrivateAddress(ip), true, ip);
  for (const ip of ['8.8.8.8', '2606:4700::1111']) assert.equal(isPrivateAddress(ip), false, ip);
});

test('file names are cleaned', () => {
  assert.equal(cleanName('../../etc/passwd'), 'passwd');
  assert.equal(cleanName('şəkil <1>.png'), 'şəkil _1_.png');
  assert.equal(cleanName('...'), 'file');
});

test('@all needs a word end, topic references prefer the longest title', () => {
  assert.deepEqual(mentionedIds('@all baxın', people), ['all']);
  assert.deepEqual(mentionedIds('@allah bilir', people), []);
  assert.deepEqual(mentionedIds('@hamıya deyirəm, @все', people), ['all']);
  const topics = [{ id: 1, title: 'Kofe' }, { id: 2, title: 'Kofe brendi' }];
  assert.deepEqual(findTopicRefs('bax #kofe brendində nə dedik, #Kofe-də yox', topics).map((r) => r.id), [2, 1]);
  assert.deepEqual(findTopicRefs('https://x.az/a#kofe', topics), []);
});

test('portraits keep only allowed shapes and palette colours', () => {
  const body = '<rect width="96" height="96" fill="#fff"/><circle cx="48" cy="48" r="9" fill="red"/><path d="M0 0L9 9" stroke="#222"/><g><ellipse cx="1" cy="1" rx="2" ry="2" fill="url(#g)"/></g>';
  const ok = cleanSvg(`<?xml version="1.0"?><svg viewBox="0 0 96 96" width="500" onload="alert(1)">${body}</svg>`);
  assert.match(ok, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 96 96">/);
  assert.doesNotMatch(ok, /onload|500|red|#fff"/);
  assert.match(ok, /fill="#f7f4f3"/);
  for (const bad of [`<svg viewBox="0 0 96 96">${body}<script>1</script></svg>`, `<svg viewBox="0 0 96 96">${body}`, `<svg viewBox="0 0 96 96">${body}<image href="http://x"/></svg>`, `<svg viewBox="0 0 96 96">${body}</svg>tail`, 'x']) assert.equal(cleanSvg(bad), null, bad.slice(-40));
  assert.doesNotMatch(cleanSvg(`<svg viewBox="0 0 96 96">${body}<path d="M0 0" fill="url(http://evil)" clip-path="url(http://evil)"/></svg>`), /evil/);
  assert.equal(snapColor('rgb(255, 255, 255)'), '#f7f4f3');
});

test('command lines are split like a shell does', () => {
  assert.deepEqual(splitCommand('npx -y "@x/my server" \'a b\' --k=v'), ['npx', '-y', '@x/my server', 'a b', '--k=v']);
  assert.deepEqual(splitCommand('node /Volumes/My\\ Disk/s.js --dir="/a b" ""'), ['node', '/Volumes/My Disk/s.js', '--dir=/a b', '']);
  assert.deepEqual(splitCommand('C:\\bin\\x.exe "C:\\My Docs" "a \\"b\\""'), ['C:\\bin\\x.exe', 'C:\\My Docs', 'a "b"']);
});

test('a bulleted list after a numbered one stays separate', () => {
  assert.equal(renderMarkdown('1. a\n2. b\n- c'), '<ol><li>a</li><li>b</li></ol><ul><li>c</li></ul>');
});

test('pasted skill links are recognised', () => {
  const p = (text) => { const { type, id, owner, repo, rest, name, url } = parseSkillLink(text) ?? {}; return type && (id ?? url ?? [owner, repo, (rest ?? []).join('/'), name ?? ''].join(' ')); };
  assert.equal(p('https://skills.sh/anthropics/skills/pdf'), 'anthropics/skills/pdf');
  assert.equal(p('www.skills.sh/anthropics/skills/pdf?x=1'), 'anthropics/skills/pdf');
  assert.equal(p(' https://github.com/a/b.git '), 'a b  ');
  assert.equal(p('https://github.com/a/b/blob/main/skills/x/SKILL.md'), 'a b main/skills/x/SKILL.md ');
  assert.equal(p('https://raw.githubusercontent.com/a/b/refs/heads/main/x/SKILL.md'), 'a b main/x/SKILL.md ');
  assert.equal(p('$ npx skills@latest add a/b --skill "x"'), 'a b  x');
  assert.equal(p('a/b@x'), 'a b  x');
  assert.equal(p('https://gist.github.com/me/123'), 'https://gist.github.com/me/123/raw');
  assert.equal(p('https://x.az/skill.md'), 'https://x.az/skill.md');
  for (const bad of ['', 'salam', 'ftp://x.az/a.md', 'https://github.com/a', 'github.com/a']) assert.equal(p(bad), undefined, bad);
});

test('message numbers are found, colours and unknown numbers are not', () => {
  const find = (text) => findMessageRefs(text, (id) => id <= 30).map((m) => [m.id, text.slice(m.start, m.end)]);
  assert.deepEqual(find('Amma #20-də dediyim, (#3) və #7.'), [[20, '#20'], [3, '#3'], [7, '#7']]);
  assert.deepEqual(find('#202020 #1f6 #99 a#5 ##5 /#5 &#5; #5a'), []);
});

test('the models of Claude Code are read with their versions', () => {
  const efforts = ['low', 'high', 'unheard'];
  const models = [
    { value: 'default', resolvedModel: 'claude-opus-5-5', displayName: 'Default (recommended)' },
    { value: 'opus', resolvedModel: 'claude-opus-5-5', displayName: 'Opus 5.5', supportedEffortLevels: efforts },
    { value: 'opusplan', resolvedModel: 'claude-opus-5-5', displayName: 'Opus 5.5', supportedEffortLevels: efforts },
    { value: 'claude-opus-4-8', resolvedModel: 'claude-opus-4-8', displayName: 'Opus 4.8', supportedEffortLevels: efforts },
    { value: 'haiku', resolvedModel: 'claude-haiku-4-5-20251001', displayName: 'Haiku 4.5' },
  ];
  const list = claudeModels(`noise\n${JSON.stringify({ type: 'control_response', response: { response: { models } } })}\n`);
  assert.deepEqual(list.map((m) => [m.id, m.label, m.latest]), [['opus', 'Opus 5.5', true], ['claude-opus-5-5', 'Opus 5.5', false], ['claude-opus-4-8', 'Opus 4.8', false], ['haiku', 'Haiku 4.5', true], ['claude-haiku-4-5-20251001', 'Haiku 4.5', false]]);
  assert.deepEqual([list[0].family, list[0].version, list[0].efforts, list[3].efforts], ['Opus', '5.5', ['low', 'high'], []]);
  for (const broken of [null, '', '{}', '{"response":{"response":{"models":"x"}}}']) assert.deepEqual(claudeModels(broken), []);
});

test('the models of Codex are grouped, and the newest version of each can be followed', () => {
  const model = (slug, display_name, efforts, visibility = 'list') => ({ slug, display_name, visibility, supported_reasoning_levels: efforts.map((effort) => ({ effort })) });
  const list = codexModels(JSON.stringify({ models: [
    model('gpt-6-sol', 'GPT-6-Sol', ['low', 'high', 'ultra']), model('gpt-6.1-terra', 'GPT-6.1 Terra', ['low']), model('gpt-10-sol', 'GPT-10-Sol', ['low']), model('gpt-5.6-sol', 'GPT-5.6-Sol', ['low'], 'hide'), model('gpt-reserve', 'GPT-Reserve', ['low']),
  ] }));
  assert.deepEqual(list.map((m) => [m.id, m.label, m.runs]), [
    ['latest:sol', 'GPT-10 Sol', 'gpt-10-sol'], ['gpt-6-sol', 'GPT-6 Sol', undefined], ['latest:terra', 'GPT-6.1 Terra', 'gpt-6.1-terra'], ['gpt-6.1-terra', 'GPT-6.1 Terra', undefined], ['gpt-10-sol', 'GPT-10 Sol', undefined], ['gpt-reserve', 'GPT-Reserve', undefined],
  ]);
  assert.deepEqual(list[1].efforts, ['low', 'high']);
  for (const broken of [null, '', '{}', 'x']) assert.deepEqual(codexModels(broken), []);
});

test('an effort the model does not know becomes the nearest lower one', () => {
  assert.equal(fitEffort('xhigh', ['low', 'medium', 'high', 'max']), 'high');
  assert.equal(fitEffort('low', ['medium', 'high']), 'medium');
  assert.equal(fitEffort('max', []), 'max');
  assert.equal(fitEffort(undefined, ['low']), 'low');
});
