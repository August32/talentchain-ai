import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ESLint } from 'eslint';
import { APP_NAV_ITEMS, ROLE_DISPLAY_META } from '../src/stores/authStore.ts';

const source = path => readFileSync(new URL('../src/' + path, import.meta.url), 'utf8');

test('主题别名来自唯一令牌表，关键前景背景满足 4.5:1', () => {
  const tokens = new Map();
  for (const [, key, value] of source('styles/tokens.css').matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
    assert.ok(!tokens.has(key), key);
    tokens.set(key, value);
  }
  const css = source('styles/index.css');
  assert.match(css, /@import ['"]\.\/tokens\.css['"]/);
  const theme = css.match(/@theme\s*\{([^}]+)\}/)[1];
  const aliases = new Map([...theme.matchAll(/(--[\w-]+):\s*var\((--[\w-]+)\);/g)].map(m => m.slice(1)));
  for (const target of aliases.values()) assert.ok(tokens.has(target), target);
  const luminance = key => {
    const hex = tokens.get(aliases.get('--color-' + key) ?? '--' + key);
    assert.match(hex, /^#[a-f0-9]{6}$/i);
    const [r,g,b] = hex.slice(1).match(/../g).map(n => parseInt(n,16)/255)
      .map(n => n <= 0.04045 ? n/12.92 : ((n+0.055)/1.055)**2.4);
    return 0.2126*r + 0.7152*g + 0.0722*b;
  };
  for (const [fg,bg] of [['primary','canvas'],['secondary','surface'],['on-accent','accent'],
    ['sidebar-text','sidebar-bg-start'],['sidebar-text','sidebar-bg-end']]) {
    const [a,b] = [luminance(fg),luminance(bg)].sort((x,y) => y-x);
    assert.ok((a+0.05)/(b+0.05) >= 4.5, fg);
  }
});

test('每个受保护页面恰好对应一个导航项，角色首页可达', () => {
  const routes = [...source('App.tsx').matchAll(/<Route path="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(routes.sort(), ['*', '/', '/login', ...APP_NAV_ITEMS.map(n => n.path)].sort());
  assert.equal(new Set(routes).size, routes.length);
  for (const [role,meta] of Object.entries(ROLE_DISPLAY_META)) {
    assert.ok(APP_NAV_ITEMS.some(n => n.path === meta.homePath && n.roles.includes(role)));
  }
});

test('真实 ESLint 配置拒绝硬编码颜色与间距，允许令牌和业务差值', async () => {
  const eslint = new ESLint();
  const lint = async text => (await eslint.lintText('export const Sample = () => ' + text,
    { filePath: 'src/TemporarySample.tsx' }))[0].messages.map(m => m.ruleId);
  for (const jsx of ['<i className="bg-[#abc]"/>','<i style={{color:"rgb(1 2 3)"}}/>',
    '<i className={' + String.fromCharCode(96) + 'text-purple-600' + String.fromCharCode(96) + '}/>']) {
    assert.deepEqual(await lint(jsx), ['talentchain/no-hardcoded-colors']);
  }
  for (const jsx of ['<i className="gap-[9px]"/>','<i style={{marginTop:9}}/>']) {
    assert.deepEqual(await lint(jsx), ['talentchain/no-hardcoded-spacing']);
  }
  assert.deepEqual(await lint('<i className="bg-surface gap-2" style={{padding:"var(--spacing)"}} data-gap={{gap:5}.gap}/>'), []);
});
