import { describe,it,expect } from 'vitest';
import { tradeFeed } from '../trade-feed';
describe('trade syndication',()=>{
 const row={slug:'hvac',plural:'heating & cooling firms',intro:'<Demo> & text',updatedAt:'2026-11-25T10:00:00Z'};
 it('publishes dated content, newest first, with safe XML and stable canonical IDs',()=>{const out=tradeFeed([row,{...row,slug:'roofers',updatedAt:'2026-11-28'}]);expect(out.indexOf('roofers')).toBeLessThan(out.indexOf('hvac'));expect(out).toContain('&lt;Demo&gt; &amp; text');expect(out).toContain('utm_medium=rss');expect(out).toContain('/hvac</guid>');});
 it('omits undated, unsupported and empty entries',()=>expect(tradeFeed([{...row,updatedAt:undefined},{...row,slug:'a/b'},{...row,intro:''}])).not.toContain('<item>'));
});
