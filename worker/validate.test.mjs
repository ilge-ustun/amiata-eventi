import assert from 'node:assert/strict';
import { validatePageUrl as v } from './src/validate.js';
const ok = (u, exp) => { const r = v(u); assert.equal(r.ok, true, `${u}: ${r.reason}`); if (exp) assert.equal(r.url, exp); };
const no = (u) => assert.equal(v(u).ok, false, u);
ok('https://www.instagram.com/proloco_arcidosso/', 'https://www.instagram.com/proloco_arcidosso/');
ok('https://instagram.com/Proloco_Arcidosso?igsh=abc', 'https://www.instagram.com/proloco_arcidosso/');
ok('https://www.facebook.com/proloco.comunedisantafiora', 'https://www.facebook.com/proloco.comunedisantafiora/');
ok('https://m.facebook.com/groups/877544668944891/', 'https://www.facebook.com/groups/877544668944891/');
ok('https://www.facebook.com/profile.php?id=1000123456', 'https://www.facebook.com/profile.php?id=1000123456');
ok('https://www.facebook.com/people/Pro-Loco/61550000000000/', 'https://www.facebook.com/profile.php?id=61550000000000');
no('http://www.instagram.com/x/');                 // not https
no('https://instagram.com.evil.io/x/');            // look-alike
no('https://lnstagram.com/x/');                    // look-alike
no('https://instagr.am/x');                        // shortener
no('https://fb.me/x');                             // shortener
no('https://www.instagram.com/p/DgaFwzMiC/');      // a post, not a profile
no('https://www.facebook.com/sharer/sharer.php?u=x');
no('https://user:pw@www.facebook.com/page/');
no('https://www.facebook.com:8443/page/');
no('javascript:alert(1)');
no('');
console.log('validate: all tests passed');
