import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {CARD_TEMPLATES, cardDocument, posterSvg} from '../src/remix/toys.ts';

const example = {
  seed: 0x13243, phase: 'dawn', subtitle: 'Nova & 我 / 今晚「晴」',
  projects: ['rhinebar', 'B < C'], stars: [{x:30,y:70,label:'今晚 & 明天',color:'pink'}],
};

test('poster is a self-contained SVG using the selected scene content and seed', () => {
  const text = posterSvg(example);
  assert.equal(posterSvg(example),text);
  assert.notEqual(posterSvg({...example, seed:1985}),text);
  assert.notEqual(posterSvg({...example, phase:'midnight'}),text);
  for (const part of ['Nova &amp; 我','DAWN','rhinebar','B &lt; C','今晚 &amp; 明天','00013243']) assert.ok(text.includes(part), part);
  assert.doesNotMatch(text,/<(?:script|foreignObject|image)\b/);
});

test('poster treats visitor text as XML text and only emits valid chart coordinates', () => {
  const text = posterSvg({...example, subtitle:'字<test>\u0000', stars:[{x: Infinity,y:NaN,label:'> " &',color:'constructor'}]});
  assert.match(text,/字&lt;test&gt;/);
  assert.match(text,/&gt; &quot; &amp;/);
  assert.doesNotMatch(text,/<test>|\x00|Infinity|NaN|function Object/);
});

test('each of the three templates provides a pair of editable files', () => {
  assert.equal(CARD_TEMPLATES.length,3);
  assert.equal(new Set(CARD_TEMPLATES.map(t=>t.id)).size,3);
  assert.ok(CARD_TEMPLATES.every(t=>t.html.includes('<article>') && t.css.includes('article{')));
});

const require = createRequire(import.meta.url);
let JSDOM;
try { ({JSDOM} = require(process.env.ZM_JSDOM_PATH || 'jsdom')); } catch { /* optional browser DOM test dependency */ }

test('card keeps static styling and text, excludes remote loads, navigation and executable elements', {skip:!JSDOM}, () => {
  const dom = new JSDOM('<!doctype html><body>');
  const html = '<header class="ok">访客卡</header><a href="/goto" onclick="noop()">label</a><meta http-equiv="refresh"><img src="/a"><div style="color:blue">art</div>';
  const doc = new JSDOM(cardDocument(html, '.ok{color:cyan}', dom.window.document)).window.document;
  assert.equal(doc.querySelector('header.ok').textContent,'访客卡');
  assert.equal(doc.body.textContent,'访客卡labelart');
  assert.equal(doc.querySelectorAll('a,img,iframe,script,meta[http-equiv="refresh"],[onclick]').length,0);
  assert.ok(doc.querySelector('style').textContent.includes('.ok{color:cyan}'));
  assert.ok(doc.querySelector('meta[http-equiv="Content-Security-Policy"]').content.includes("default-src 'none'"));
  for (const template of CARD_TEMPLATES) {
    const parsed = new JSDOM(cardDocument(template.html, template.css, dom.window.document));
    assert.ok(parsed.window.document.querySelector('article'));
    parsed.window.close();
  }
  dom.window.close();
});
