// Dig: Edit info can change the audio a song plays: the link typed there, read by app.js's audioFromLink
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const audioFromLink = new Function(`${src.match(/ {2}function audioFromLink\(link\) \{[\s\S]*?\n {2}\}\n/)[0]}return audioFromLink;`)();

test('Edit info: YouTube and SoundCloud links become the song audio, anything else is refused', () => {
  assert.deepStrictEqual(audioFromLink('https://youtu.be/dQw4w9WgXcQ?si=x'), { platform: 'youtube', id: 'dQw4w9WgXcQ', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' });
  assert.strictEqual(audioFromLink('https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=x').id, 'dQw4w9WgXcQ');
  assert.deepStrictEqual(audioFromLink('https://soundcloud.com/spaceghostpurrparchive/bloody-mary'), { platform: 'soundcloud', id: 'sc_soundcloud_com_spaceghostpurrparchive_bloody_mary', url: 'https://soundcloud.com/spaceghostpurrparchive/bloody-mary' });
  assert.strictEqual(audioFromLink('hello'), null);
  assert.strictEqual(audioFromLink('https://example.com/a.mp3'), null);
});
